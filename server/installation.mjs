// @ts-check
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { APP_ENTRY, APP_ROOT, SITE_BUILD_ENTRY } from "../plugins/roots.mjs";

export const APPLICATION_RESOURCES = Object.freeze([
  "index.html",
  APP_ENTRY,
  "src/style.css",
  "src/features/composer/preview/preview-entry.ts",
  "packages/image-editor/src/worker/worker.ts",
  SITE_BUILD_ENTRY,
]);

/** @param {string} [packageRoot] */
export function inspectApplicationResources(packageRoot = APP_ROOT) {
  const root = realpathSync(packageRoot);
  return APPLICATION_RESOURCES.filter((resource) => {
    try {
      const path = resolve(root, resource);
      if (realpathSync(path) !== path || !statSync(path).isFile()) return true;
      accessSync(path, constants.R_OK);
      return false;
    } catch {
      return true;
    }
  });
}
