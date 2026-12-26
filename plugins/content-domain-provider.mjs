// @ts-check
// The Content half of the shared domain file-provider transport.
//
// A domain descriptor is deliberately small: where its records live, which
// Node entry the dev server loads, and how a wire operation name maps to a
// store method. Everything about HTTP, capabilities and error serialization
// belongs to `domain-file-provider-plugin.mjs`, so adding a domain is this file
// plus one line in the plugin's descriptor list.

import { join, resolve } from "node:path";
import { appModuleId } from "./roots.mjs";

export const CONTENT_DOMAIN = "content";

/**
 * Host-root-relative default for the Content directory. `DEFAULT_SETTINGS` in
 * `server/config/settings.ts` is the authority; this repeats the value because
 * plugin modules run in the Vite config graph and cannot import TypeScript.
 * `plugins/__tests__/content-domain-provider.test.ts` pins the two together.
 */
export const CONTENT_DIR_DEFAULT = "cms/content";
export const CONTENT_DIR_ENV = "ZUDO_COMPOSER_CONTENT_DIR";

/**
 * Explicit absolute option, then the host-root-relative environment override,
 * then the documented default.
 *
 * @param {string} workspaceRoot
 * @param {string | undefined} configured
 * @param {Record<string, string | undefined>} [env]
 */
export function resolveContentRoot(workspaceRoot, configured, env = process.env) {
  if (configured !== undefined) {
    if (resolve(configured) !== configured) throw new Error("Content root must be an absolute resolved path.");
    return configured;
  }
  const override = env[CONTENT_DIR_ENV]?.trim();
  return resolve(workspaceRoot, override ? override : CONTENT_DIR_DEFAULT);
}

/** @param {unknown} payload @param {string} key */
function field(payload, key) {
  return payload === null || typeof payload !== "object" ? undefined : /** @type {any} */ (payload)[key];
}

/**
 * One wire operation per `ContentStore` method, plus the two initialization
 * entry points.
 *
 * There is no `applyTransaction`: Content's own `transact` already is a single
 * atomic request carrying its whole operation list and its own expected
 * mutation token, so the shared `{expectedMutationToken, steps}` envelope would
 * be a second one wrapped around it. A domain with no batch operation of its
 * own should supply `applyTransaction` instead.
 */
const OPERATIONS = {
  "read-all": (store) => store.readAll(),
  "mutation-token": (store) => store.mutationToken(),
  transact: (store, payload) => store.transact(payload),
  "reconcile-publication": (store, payload) =>
    store.reconcilePublication(field(payload, "reconciliations") ?? [], field(payload, "activationGeneration")),
  "list-models": (store) => store.listModels(),
  "get-model": (store, payload) => store.getModel(field(payload, "id")),
  "put-model": (store, payload) => store.putModel(field(payload, "record")),
  "delete-model": (store, payload) => store.deleteModel(field(payload, "id")),
  "count-entries": (store, payload) => store.countEntries(field(payload, "modelId")),
  "get-entry": (store, payload) => store.getEntry(field(payload, "id")),
  "page-entries": (store, payload) => store.pageEntries(field(payload, "modelId"), field(payload, "options") ?? {}),
  "scan-entries": (store, payload) => store.scanEntries(field(payload, "modelId")),
  "put-entry": (store, payload) => store.putEntry(field(payload, "record")),
  "delete-entry": (store, payload) => store.deleteEntry(field(payload, "id")),
  "remove-field": (store, payload) => store.removeField(field(payload, "modelId"), field(payload, "fieldId")),
  seed: (store, payload) => store.seed(field(payload, "seed")),
  clear: (store) => store.clear(),
  initialize: (store) => store.initialize(),
  "start-fresh": (store) => store.startFresh(),
};

/**
 * History, compare and restore for the Content editor, answered by the shared
 * editorial boundary over the same store. Each returns an `{ok}` envelope so a
 * refusal keeps its field diagnostics on the wire.
 */
export const CONTENT_EDITORIAL_OPERATIONS = [
  "editorial-read", "editorial-fields", "editorial-revisions", "editorial-revision", "editorial-compare",
  "editorial-validate", "editorial-check", "editorial-save", "editorial-restore", "editorial-unpublish", "editorial-republish", "editorial-trash", "editorial-trash-list", "editorial-trash-restore", "editorial-publication", "editorial-operation",
];

/** Bounded Article title/body proposals through the host's Assistant provider. */
export const CONTENT_AI_OPERATIONS = ["content-ai-status", "content-ai-scope", "content-ai-prepare", "content-ai-read", "content-ai-apply", "content-ai-undo"];

/**
 * @param {{contentRoot?: string, sourceOwned?: boolean, release?: {workspaceRoot?: string, packIdentity?: unknown, stylesPath?: string}}} [options]
 */
export default function contentDomainProvider(options = {}) {
  return {
    domain: CONTENT_DOMAIN,
    entryModule: "src/content/storage/file-provider/dev-server-entry.ts",
    /** @param {string} workspaceRoot */
    resolveRoot: (workspaceRoot) => resolveContentRoot(workspaceRoot, options.contentRoot),
    /** @param {any} module @param {string} root @param {any} [server] */
    bind: (module, root, server) => {
      // Published values come only from the activated SiteProject release, read
      // the same way the delivery source reads it.
      const release = options.release;
      const readActivated = release && server
        ? async () => {
          const reader = await server.ssrLoadModule(appModuleId("server/site-project-local/dev-reader.ts"));
          return reader.readActivatedContentRelease(release);
        }
        : async () => null;
      /** @type {Promise<any> | undefined} */ let contentAi;
      const contentAiHost = () => contentAi ??= (async () => {
        // The transport refuses proposal operations on a source-owned host, so its status must not offer them.
        if (options.sourceOwned || !release || !server) return null;
        const { loadHostConfig } = await import("../server/host-context.mjs");
        const hostConfig = await loadHostConfig(release.workspaceRoot ?? process.cwd());
        const config = hostConfig.assistant;
        if (!config) return null;
        const factory = await server.ssrLoadModule(appModuleId("server/content-ai/proposer-factory.ts"));
        // Private to this host installation; never published or exported.
        return { provider: await factory.createHostContentAiProvider(config), canApply: config.permission === "apply", proposalRoot: join(hostConfig.paths.data, "content-ai"), contentFields: config.contentFields };
      })();
      const policy = server && release ? (async () => {
        const { loadHostConfig } = await import("../server/host-context.mjs");
        const config = await loadHostConfig(release.workspaceRoot ?? process.cwd());
        const loader = await server.ssrLoadModule(appModuleId("server/content-validation/loader.ts"));
        return loader.loadContentValidation(config);
      })() : Promise.resolve(undefined);
      return {
        isDomainError: module.isContentPersistenceError,
        createStore: async (workspaceId) => module.createWorkspaceScopedContentStore(root, workspaceId, await policy),
        operations: {
          ...OPERATIONS,
          ...Object.fromEntries(CONTENT_EDITORIAL_OPERATIONS.map((operation) => [
            operation,
            /** @param {any} store @param {unknown} payload */
            (store, payload) => module.runContentEditorial(store, readActivated, operation, payload),
          ])),
          ...Object.fromEntries(CONTENT_AI_OPERATIONS.map((operation) => [
            operation,
            /** @param {any} store @param {unknown} payload */
            (store, payload) => module.runContentAi(store, readActivated, contentAiHost, operation, payload),
          ])),
        },
      };
    },
  };
}

export { OPERATIONS as CONTENT_PROVIDER_OPERATIONS };
