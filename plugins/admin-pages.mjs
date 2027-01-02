// @ts-check
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { APP_ROOT, fsModuleId } from "./roots.mjs";
import { packageRootAbove } from "./component-pack.mjs";
import { loadToolModule } from "../server/module-evaluator.mjs";
import {
  connectRequestHead, createDevCapability, FILE_PROVIDER_CAPABILITY_HEADER, FILE_PROVIDER_MAX_BODY_BYTES,
  json, readBody, sendConnectResponse, validateRequestHead,
} from "./file-provider-http.mjs";

const localEndpoint = "/__zudo_composer_admin_pages";
const registry = resolve(APP_ROOT, "src/app/admin-pages/installed.ts");

/**
 * Only editor builds load this registry. Each literal dynamic import is fixed before any record is read.
 * @param {string} workspaceRoot
 * @param {readonly import("../src/shared/admin-pages").AdminPageConfig[]} pages
 * @param {{authoringBase?: string, service?: import("../src/shared/admin-page-access").AdminPageService}} options
 * @returns {import("vite").Plugin}
 */
export function adminPagesPlugin(workspaceRoot, pages, options) {
  const fromHost = createRequire(resolve(workspaceRoot, "package.json"));
  const entries = pages.map(page => {
    const path = fromHost.resolve(page.module);
    if (!fromHost(resolve(packageRootAbove(path), "package.json")).exports) throw new Error("adminPages requires public package exports.");
    return { page, path };
  });
  const hosted = options.authoringBase !== undefined;
  const endpoint = hosted ? options.authoringBase + "/admin-pages" : localEndpoint;
  /** @type {string | undefined} */
  let capability;
  return {
    name: "composer-admin-pages",
    enforce: "pre",
    config() {
      return { server: { fs: { allow: entries.map(({ path }) => packageRootAbove(path)) } } };
    },
    configResolved(config) {
      if (!hosted && config.command === "serve") capability = createDevCapability();
    },
    load(id) {
      // Vite versions installed dependencies. Leave resource queries such as ?raw to Vite.
      const path = id.replace(/\?v=[a-f0-9]+$/i, "");
      if (resolve(path) !== registry || (!hosted && !capability)) return;
      const imports = entries.map(({ page, path }) =>
        `{ ...${JSON.stringify(page)}, load: () => import(${JSON.stringify(fsModuleId(path))}) }`);
      const headers = { "content-type": "application/json", ...(capability ? { [FILE_PROVIDER_CAPABILITY_HEADER]: capability } : {}) };
      return `export const installedAdminPages = {
        pages: [${imports.join(",")}],
        send(data, signal) {
          return fetch(${JSON.stringify(endpoint)}, { method: "POST", headers: ${JSON.stringify(headers)},
            credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store", signal, body: JSON.stringify(data) });
        }
      };`;
    },
    async configureServer(server) {
      const key = capability;
      if (!key) return;
      const { adminPageResponse } = /** @type {typeof import("../src/shared/admin-page-access")} */ (
        await loadToolModule("src/shared/admin-page-access.ts")
      );
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== localEndpoint) return next();
        const head = connectRequestHead(req);
        const refused = validateRequestHead(head, localEndpoint, key);
        if (refused) return sendConnectResponse(res, refused);
        try {
          const data = JSON.parse(await readBody(req, FILE_PROVIDER_MAX_BODY_BYTES));
          const headers = new globalThis.Headers();
          for (const [name, value] of Object.entries(head.headers)) if (value !== undefined && name !== FILE_PROVIDER_CAPABILITY_HEADER) headers.set(name, value);
          const request = new globalThis.Request(new URL(localEndpoint, head.headers.origin), { method: "POST", headers });
          const result = await adminPageResponse(pages, options.service, request, data);
          sendConnectResponse(res, json(result.status, result.body));
        } catch {
          sendConnectResponse(res, json(400, { error: "Invalid page request" }));
        }
      });
    },
  };
}
