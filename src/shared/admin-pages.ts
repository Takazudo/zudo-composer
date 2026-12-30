/** Only reviewed host configuration supplies these values. No record or URL selects an import. */
export const ADMIN_PAGE_ICONS = ["files", "folder", "layers", "list", "network", "image", "file-text", "house"] as const;

export interface AdminPageConfig {
  readonly id: string;
  readonly label: string;
  readonly icon: typeof ADMIN_PAGE_ICONS[number];
  /** Absolute path under the editor origin. The entire subtree belongs to this page. */
  readonly prefix: string;
  /** Public package export, resolved from the host at build time. */
  readonly module: string;
  /** Every grant is required. */
  readonly permissions: readonly string[];
}

export function insidePage(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

const builtins = ["sitemapper", "content", "assets", "composer", "mapping"];
const reserved = new Set([...builtins, "site", "website-preview", "uploaded-assets", "api", "src", "node_modules"]);
const slug = /^[a-z][a-z0-9-]{0,63}$/;
const publicModule = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._~-]*)*$/;

function invalid(reason: string): never {
  throw new Error("zudo-composer config: adminPages " + reason);
}

/** Allow a final slash only. Reject alternate encodings, dot segments and URL syntax outright. */
export function parseAdminPages(input: unknown): readonly AdminPageConfig[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) invalid("must be an array.");
  const pages: AdminPageConfig[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) invalid("requires page objects.");
    const { id, label, icon, prefix: raw, module, permissions } = item as AdminPageConfig;
    if (typeof id !== "string" || !slug.test(id) || builtins.includes(id) || pages.some(page => page.id === id)) invalid("requires unique, non-reserved ids.");
    if (typeof label !== "string" || !label.trim() || label.length > 80 || !ADMIN_PAGE_ICONS.includes(icon)) invalid("requires a label and supported icon for " + id);
    if (typeof raw !== "string" || !raw.startsWith("/")) invalid("requires an absolute prefix for " + id);
    const prefix = raw.replace(/\/$/, "");
    const parts = prefix.slice(1).split("/");
    if (!parts.every(part => slug.test(part)) || reserved.has(parts[0]!) ||
      pages.some(page => insidePage(prefix, page.prefix) || insidePage(page.prefix, prefix))) invalid("has a reserved, invalid or overlapping prefix for " + id);
    if (typeof module !== "string" || !publicModule.test(module) || module.split("/").includes("src")) invalid("requires a public module for " + id);
    if (!Array.isArray(permissions) || !permissions.length || ![...permissions].every(value => typeof value === "string" && /^[a-z][a-z0-9._:-]{0,127}$/.test(value))) invalid("requires named permissions for " + id);
    pages.push({ id, label: label.trim(), icon, prefix, module, permissions: [...permissions] });
  }
  return pages;
}
