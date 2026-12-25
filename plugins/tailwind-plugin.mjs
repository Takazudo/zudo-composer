// @ts-check
// Tailwind belongs to the tool, while stylesheets and @source bases belong to
// the host. A host outside this repository cannot resolve the tool's packages
// through its own node_modules.

import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { APP_ROOT } from "./roots.mjs";

/** @type {import("vite").Alias[] | undefined} */
let resolverAliases;

/**
 * The Vite aliases that resolve `tailwindcss/*` CSS from the tool root. Shared
 * with the pack source graph so it attests the file Vite actually loads.
 *
 * Tailwind 4.3's Vite plugin has no public customCssResolver option; its
 * internal CSS resolver consults Vite aliases, but bypasses ordinary plugins'
 * resolveId hooks.
 * @returns {import("vite").Alias[]}
 */
export function tailwindResolverAliases() {
  if (resolverAliases) return resolverAliases;
  const requireFromTool = createRequire(resolve(APP_ROOT, "package.json"));
  const manifestPath = requireFromTool.resolve("tailwindcss/package.json");
  const specifiers = Object.keys(requireFromTool(manifestPath).exports)
    .filter((subpath) => subpath !== ".")
    .map((subpath) => `tailwindcss/${subpath.slice(2)}`);
  // The CSS subpaths are public package exports, with and without .css. Honor
  // exports instead of inventing paths, and keep the other exports (e.g.
  // tailwindcss/colors) under ordinary importer-based resolution.
  const isStylesheet = (/** @type {string} */ specifier) => requireFromTool.resolve(specifier).endsWith(".css");
  const others = specifiers.filter((specifier) => !isStylesheet(specifier)).map((specifier) => specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  resolverAliases = [
    ...specifiers.filter(isStylesheet).map((find) => ({ find, replacement: requireFromTool.resolve(find) })),
    // Any other subpath becomes a file the tool's Tailwind does not have, so a
    // misspelled import fails there even when the host could resolve it.
    { find: new RegExp(`^(?!(?:${others.join("|")})$)tailwindcss/(.+?)(?:\\.css)?$`), replacement: `${dirname(manifestPath)}/$1.css` },
  ];
  return resolverAliases;
}

/** @returns {import("vite").Plugin[]} */
export function tailwindPlugin() {
  return [
    {
      name: "zudo-composer-tailwind-resolver",
      enforce: "pre",
      config() {
        return { resolve: { alias: tailwindResolverAliases() } };
      },
    },
    ...tailwindcss(),
  ];
}

export default tailwindPlugin;
