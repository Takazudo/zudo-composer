// @ts-check
// The dev server the `zudo-composer dev` command boots.
//
// Vite's `root` is the *host* project, because that is where the host's
// `node_modules`, `public/` and CMS data live. The package's own modules —
// `index.html`, `src/main.tsx`, every plugin's SSR entry — are outside that
// root and are addressed through `/@fs` (`appModuleId`). The config is
// therefore built here in JavaScript rather than read from a `vite.config.ts`:
// an installed package has no config file at the host root to be found.

import { editorReview, nativeEditorReview } from "./mcp/editor-review.mjs";
import { inspectApplicationResources } from "./installation.mjs";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "vite";
import { adminPagesPlugin } from "../plugins/admin-pages.mjs";
import tailwindPlugin from "../plugins/tailwind-plugin.mjs";
import composerFileProviderPlugin from "../plugins/composer-file-provider-plugin.mjs";
import domainFileProviderPlugin from "../plugins/domain-file-provider-plugin.mjs";
import contentDomainProvider from "../plugins/content-domain-provider.mjs";
import mappingDomainProvider from "../plugins/mapping-domain-provider.mjs";
import sitemapperDomainProvider from "../plugins/sitemapper-domain-provider.mjs";
import workspaceDomainProvider, { resolveWorkspaceRegistryRoot } from "../plugins/workspace-domain-provider.mjs";
import { siteProjectSourcePlugin } from "../plugins/site-project-source-plugin.mjs";
import composerAppHtmlPlugin, { APP_ENTRY_MODULE } from "../plugins/composer-app-html.mjs";
import componentPackPlugin from "../plugins/component-pack-plugin.mjs";
import { devPrebundleIncludes } from "../plugins/dev-prebundle.mjs";
import hostStylesPlugin from "../plugins/host-styles-plugin.mjs";
import { APP_ROOT, resolveAppWarmupFiles, resolveFsAllow, resolvePublicDir, resolveSiteProjectLocalRoot, resolveWatchIgnored, resolveWorkspaceRoot } from "../plugins/roots.mjs";
import { createHostContextReader, loadHostConfig } from "./host-context.mjs";

import { resolveComposerModules, zudoReactOxc } from "../plugins/module-resolution.mjs";
import zudoReactIdentityPlugin from "../plugins/zudo-react-identity-plugin.mjs";

export { loadHostConfig };

export function inspectComposerInstallation() {
  const unavailable = inspectApplicationResources();
  return unavailable.length
    ? /** @type {const} */ ({ status: "unavailable", resources: unavailable })
    : /** @type {const} */ ({ status: "ready" });
}

/**
 * Packages Vite's dependency optimizer must not scan beyond the configured
 * component pack, which `componentPackPlugin` adds itself. A pack and
 * `@takazudo/zfb-md-wasm` import their glue/wasm resources with Vite's `?url`
 * query, which the optimizer cannot resolve while scanning; the asset pipeline
 * handles them on demand once they stay in the normal module graph. The name is
 * harmless when the package is not installed.
 */
export const OPTIMIZE_DEPS_EXCLUDE = Object.freeze(["@takazudo/zfb-md-wasm"]);

/**
 * A source-authority host whose structure is its generated root
 * `site-project.json` gets the generic Content binding; a host with its own
 * structure source passes `sourceContent` explicitly instead.
 * @param {string} workspaceRoot
 * @param {Awaited<ReturnType<typeof loadHostConfig>>} composerConfig
 * @param {ReturnType<typeof createHostContextReader>} readHostContext
 */
async function openDefaultSource(workspaceRoot, composerConfig, readHostContext) {
  if (!composerConfig.hostDocument || !existsSync(resolve(workspaceRoot, "site-project.json"))) return undefined;
  const authoring = await import("./authoring.mjs");
  const host = await readHostContext();
  return authoring.openSiteProjectSource({ composerConfig: host.composerConfig, pack: host.pack, packIdentity: host.packIdentity });
}

/**
 * The complete inline Vite config for a host-rooted dev server.
 * @param {import("./dev-server.mjs").ComposerDevServerOptions & { adminPageService?: import("../src/shared/admin-page-access").AdminPageService }} [options]
 */
export async function resolveComposerDevConfig(options = {}) {
  const installation = inspectComposerInstallation();
  if (installation.status === "unavailable") {
    throw new Error(`Incomplete Composer installation. Restore the installed package before starting the editor. Unavailable resources: ${installation.resources.join(", ")}`);
  }
  const workspaceRoot = resolveWorkspaceRoot(options.workspaceRoot);
  const composerConfig = await loadHostConfig(workspaceRoot, options.env);
  const { paths, settings } = composerConfig;
  const readHostContext = createHostContextReader({ workspaceRoot, env: options.env });
  const binding = options.sourceContent ?? await openDefaultSource(workspaceRoot, composerConfig, readHostContext);
  if (binding !== undefined && (!composerConfig.hostDocument
    || binding?.policy?.version !== 1 || typeof binding.recovery !== "function" || !/^[a-f0-9]{64}$/.test(binding.approvedFingerprint))) {
    throw new Error("Source Content requires a renderer and a reviewed version 1 policy.");
  }
  /** @type {Awaited<ReturnType<typeof import("./edit/authoring-lease.mjs").acquireAuthoringLease>> | undefined} */
  let activeLease;
  /**
   * @template T
   * @param {(source: import("zudo-composer/authoring").SourceContentHost) => Promise<T>} action
   */
  async function withSource(action) {
    const lease = activeLease;
    if (!binding || !lease) throw new Error("Source workspace unavailable.");
    return lease.execute(async () => {
      const { pack, packIdentity } = await readHostContext();
      const authoring = await import("./authoring.mjs");
      return action({
        composerConfig, pack, createLimits: binding.createLimits, policy: binding.policy, approvedFingerprint: binding.approvedFingerprint,
        recovery: () => binding.recovery(),
        renderer: await authoring.resolveAuthoringRendererIdentity({ composerConfig }),
        packIdentity: await authoring.resolveAuthoringPackIdentity({ composerConfig, pack, packIdentity }),
      });
    });
  }
  if (options.nativeProposalReview && (!binding || options.proposalReview)) {
    throw new Error("Native proposal review requires one source-bound editor.");
  }
  const review = options.nativeProposalReview ? nativeEditorReview(options.nativeProposalReview, withSource) : options.proposalReview;
  /** @param {"saveSourceContent" | "restoreSourceRevision" | "createSourceEntry" | "unpublishSourceEntry" | "republishSourceEntry" | "trashSourceEntry" | "listSourceTrash" | "restoreSourceEntry"} name */
  const sourceEdit = (name) => /** @param {string} workspaceId @param {any} request */ async (workspaceId, request) => {
    if (!binding || workspaceId !== binding.policy.workspaceId) throw new Error("Source workspace unavailable.");
    const authoring = await import("./authoring.mjs");
    return withSource(source => /** @type {(host: any, input: any) => Promise<unknown>} */ (authoring[name])(source, request));
  };
  const saveSourceFields = sourceEdit("saveSourceContent");
  // Resolving the pack is the first thing that can fail, and it fails loudly:
  // a host whose pack cannot be resolved has no pack, and never the bundled one.
  const componentPack = componentPackPlugin({ workspaceRoot, pack: settings.pack });
  return {
    composerConfig,
    inlineConfig: {
      configFile: /** @type {const} */ (false),
      root: workspaceRoot,
      // Committed assets only; the assets store's own content-addressed bytes
      // come from the file-provider middleware, not from here.
      publicDir: resolvePublicDir(workspaceRoot, paths.publicAssets),
      // Vite's html middlewares would look for `<root>/index.html`, which a
      // host project does not have — the package owns the shell. The app-html
      // plugin serves it instead.
      appType: /** @type {const} */ ("custom"),
      optimizeDeps: {
        exclude: [componentPack.identity.packageName, ...OPTIMIZE_DEPS_EXCLUDE],
        // Scanning starts from html under `root`, and there is none. Point the
        // scanner at the package's entry so the first request does not stall
        // on a full-reload discovery round.
        entries: [resolve(APP_ROOT, APP_ENTRY_MODULE)],
        // Pre-bundles at startup what the scanner would otherwise only find at
        // runtime and reload for: every zudo-react entry (all of them, never a
        // subset — see dev-prebundle.mjs), and the excluded pack's own
        // runtime dependencies, since the pack is excluded from scanning above
        // (#703 — every real `zudo-composer dev` boots through this config).
        include: devPrebundleIncludes({ workspaceRoot, pack: settings.pack, exclude: OPTIMIZE_DEPS_EXCLUDE }),
        // The scanner ignores `oxc` and finds no tsconfig for tool files outside
        // the host root, so it would compile JSX against `react/jsx-dev-runtime`,
        // fail, and skip pre-bundling everything it discovered.
        rolldownOptions: { transform: zudoReactOxc() },
      },
      resolve: resolveComposerModules(),
      oxc: zudoReactOxc(),
      server: {
        fs: { allow: [...resolveFsAllow(workspaceRoot), componentPack.identity.packageRoot] },
        watch: { ignored: resolveWatchIgnored([paths.data, paths.compositions, paths.content, paths.mappings, paths.sitemaps, paths.assets, paths.publicAssets, resolveSiteProjectLocalRoot(workspaceRoot)]) },
        warmup: { clientFiles: resolveAppWarmupFiles() },
      },
      // Every CMS root comes from the resolved config, passed explicitly, so
      // the plugins' own `ZUDO_COMPOSITIONS_ROOT` / `ZUDO_ASSETS_STORE_ROOT`
      // fallbacks do not apply in this lane. The SiteProject release root is
      // not a config setting and keeps its own `ZUDO_SITE_PROJECT_ROOT`.
      plugins: [
        review && { name: "composer-editor-review", configureServer(/** @type {import("vite").ViteDevServer} */ server) {
          server.middlewares.use(editorReview(review));
        } },
        ...(composerConfig.adminPages.length ? [adminPagesPlugin(workspaceRoot, composerConfig.adminPages, { service: options.adminPageService })] : []),
        zudoReactIdentityPlugin(),
        componentPack,
        hostStylesPlugin({ stylesPath: paths.styles, styles: settings.styles, configPath: composerConfig.configPath }),
        siteProjectSourcePlugin({ workspaceRoot, packIdentity: componentPack.identity, stylesPath: paths.styles }),
        composerFileProviderPlugin({
          sourceTrash: binding ? async (assetId, revision) => {
            const authoring = await import("./authoring.mjs");
            const authorizeTrash = options.authorizeTrash ?? authoring.localTrashAuthorizer(composerConfig);
            return withSource(source => authoring.trashSourceAsset({ ...source, authorizeTrash }, assetId, revision));
          } : undefined,
          onLease: lease => { activeLease = lease; }, publicAssetsRoot: paths.publicAssets, sourceOwned: binding !== undefined, workspaceRoot, compositionsRoot: paths.compositions, assetsStoreRoot: paths.assets, localSite: !!(composerConfig.hostDocument || composerConfig.nativeEditing), published: binding && { workspaceId: binding.policy.workspaceId, project: binding.policy.project } }),
        domainFileProviderPlugin({
          sourceOwned: binding !== undefined,
          workspaceRoot,
          restoreSourceRevision: binding ? sourceEdit("restoreSourceRevision") : undefined,
          sourceWorkspaceId: binding?.policy.workspaceId,
          templatePolicy: binding?.policy.templatePolicy,
          createLimits: binding?.createLimits,
          createSourceEntry: binding?.createLimits ? sourceEdit("createSourceEntry") : undefined,
          saveSourceFields: binding ? saveSourceFields : undefined,
          entryLifecycle: binding ? {
            "editorial-unpublish": sourceEdit("unpublishSourceEntry"),
            "editorial-republish": sourceEdit("republishSourceEntry"),
            "editorial-trash": sourceEdit("trashSourceEntry"),
            "editorial-trash-list": sourceEdit("listSourceTrash"),
            "editorial-trash-restore": sourceEdit("restoreSourceEntry"),
          } : undefined,
          descriptors: [
            workspaceDomainProvider({
              registryRoot: resolveWorkspaceRegistryRoot(paths.data),
              domainRoots: {
                compositions: paths.compositions,
                content: paths.content,
                mappings: paths.mappings,
                sitemaps: paths.sitemaps,
              },
            }),
            contentDomainProvider({ contentRoot: paths.content, sourceOwned: binding !== undefined, release: { workspaceRoot, packIdentity: componentPack.identity, stylesPath: paths.styles } }),
            mappingDomainProvider({ mappingsRoot: paths.mappings }),
            sitemapperDomainProvider({ sitemapsRoot: paths.sitemaps }),
          ],
        }),
        composerAppHtmlPlugin(),
        tailwindPlugin(),
      ],
    },
  };
}

/**
 * Boot the dev server and start listening.
 * @param {import("./dev-server.mjs").ComposerDevServerOptions & { adminPageService?: import("../src/shared/admin-page-access").AdminPageService }} [options]
 */
export async function startComposerDevServer(options = {}) {
  const { composerConfig, inlineConfig } = await resolveComposerDevConfig(options);
  /** @type {import("vite").ViteDevServer | undefined} */
  let started;
  try {
    const server = await createServer({
      ...inlineConfig,
      plugins: [{ name: "zudo-authoring-boot-cleanup", enforce: "pre", configureServer(/** @type {import("vite").ViteDevServer} */ server) { started = server; } }, ...(inlineConfig.plugins ?? [])],
      server: {
        ...inlineConfig.server,
        ...(options.port === undefined ? {} : { port: options.port }),
        ...(options.host === undefined ? {} : { host: options.host }),
        ...(options.strictPort === undefined ? {} : { strictPort: options.strictPort }),
      },
    });
    await server.listen();
    return { server, composerConfig };
  } catch (error) {
    await started?.close();
    throw error;
  }
}
