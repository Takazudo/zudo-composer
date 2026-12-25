import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import { parsePageMetadata, parseSiteHead, type PageMetadataBinding, type SiteHead } from "./page-metadata";
import { parseRenderCapabilities, type RenderCapabilities } from "./render-capabilities";
/** How authors read the host's components, by component id. */
export type HostComponentPresentation = Record<string, {
  /** What the component is called, in place of the pack's title. */
  name?: string;
  /** The text prop that names one use of it, such as the title of a section. */
  labelProp?: string;
  /** Its label also names what follows it in the same slot, up to the next heading. Needs `labelProp`. */
  heading?: boolean;
  /** It only arranges what it holds, so nothing is ever named after it. */
  transparent?: boolean;
}>;
export type HostEntryPresentation = Record<string, { title?: string; subtitle?: string }>;
/** By sitemap page id, the ids of the Content types whose lists come first on that page. */
export type HostListOrder = Record<string, readonly string[]>;
export interface HostDocumentConfig {
  /** Declares adapter support only. A template binding and provider authorization are still required. */
  capabilities?: RenderCapabilities;
  componentPresentation?: HostComponentPresentation;
  /** For each Content type, the keys of the fields that name an Entry in lists. Left out, the first text fields do. */
  entryPresentation?: HostEntryPresentation;
  /** The lists an author should see first on a page. The others follow in the order the page shows them. */
  listOrder?: HostListOrder;
  /** What the site says about itself in the head of every page. */
  site?: SiteHead;
  /** Which Content fields hold each page's title, description and social fields. */
  pageMetadata?: readonly PageMetadataBinding[];
  module: string;
  rendererId: string;
  rendererVersion: string;
  /** Trusted host JSX runtime package; defaults to zudo-react (`@takazudo/zfb/zudo-react`). Evaluated in an isolated server graph. */
  jsxImportSource?: string;
  /** Explicit host-relative public document assets; never inferred from a parent directory. */
  publicDir?: string;
}

export function parseHostDocument(value: unknown): HostDocumentConfig | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error("hostDocument must be a plain object.");
  const input = value as Record<string, unknown>;
  for (const key of Object.keys(input)) if (!["module", "rendererId", "rendererVersion", "publicDir", "jsxImportSource", "componentPresentation", "entryPresentation", "listOrder", "site", "pageMetadata", "capabilities"].includes(key)) throw new Error(`hostDocument.${key} is not supported.`);
  for (const key of ["module", "rendererId", "rendererVersion"]) {
    if (typeof input[key] !== "string" || !input[key].trim() || input[key] !== input[key].trim()) throw new Error(`hostDocument.${key} must be a nonempty unpadded string.`);
  }
  if (!/^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:\/[A-Za-z0-9._~-]+)*$/u.test(input.module as string)
    || (input.module as string).split("/").includes("src")) throw new Error("hostDocument.module must be a public package module specifier.");
  if (input.jsxImportSource !== undefined && (typeof input.jsxImportSource !== "string" || !/^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:\/[A-Za-z0-9._~-]+)*$/u.test(input.jsxImportSource))) throw new Error("hostDocument.jsxImportSource must be a package module specifier.");
  if (input.publicDir !== undefined && (typeof input.publicDir !== "string" || !input.publicDir || input.publicDir !== input.publicDir.trim() || input.publicDir.startsWith("/") || input.publicDir.includes("\\") || input.publicDir.split("/").some(part => !part || part === "." || part === ".."))) throw new Error("hostDocument.publicDir must be an explicit directory inside the host root.");
  const componentPresentation = presentation<HostComponentPresentation[string]>(input.componentPresentation, "componentPresentation", { name: "string", labelProp: "string", heading: "boolean", transparent: "boolean" });
  const entryPresentation = presentation<{ title?: string; subtitle?: string }>(input.entryPresentation, "entryPresentation", { title: "string", subtitle: "string" });
  const listOrder = parseListOrder(input.listOrder);
  const capabilities = parseRenderCapabilities(input.capabilities);
  const site = parseSiteHead(input.site), pageMetadata = parsePageMetadata(input.pageMetadata);
  return { ...(capabilities === undefined ? {} : { capabilities }), ...(componentPresentation === undefined ? {} : { componentPresentation }), ...(entryPresentation === undefined ? {} : { entryPresentation }), ...(listOrder === undefined ? {} : { listOrder }), ...(site === undefined ? {} : { site }), ...(pageMetadata === undefined ? {} : { pageMetadata }), module: input.module as string, rendererId: input.rendererId as string, rendererVersion: input.rendererVersion as string, ...(input.jsxImportSource === undefined ? {} : { jsxImportSource: input.jsxImportSource as string }), ...(input.publicDir === undefined ? {} : { publicDir: input.publicDir as string }) };
}

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function parseListOrder(input: unknown): HostListOrder | undefined {
  if (input === undefined) return undefined;
  if (!plain(input)) throw new Error("hostDocument.listOrder must be a plain record.");
  return Object.fromEntries(Object.entries(input).map(([page, types]) => {
    if (!Array.isArray(types) || !types.length || new Set(types).size !== types.length || types.some((type) => typeof type !== "string" || !type || type !== type.trim())) throw new Error(`hostDocument.listOrder.${page} must list each Content type id once.`);
    return [page, [...types as string[]]];
  }));
}

function presentation<T extends object>(input: unknown, name: string, shape: Readonly<Record<string, "string" | "boolean">>): Record<string, T> | undefined {
  if (input === undefined) return undefined;
  if (!plain(input)) throw new Error(`hostDocument.${name} must be a plain record.`);
  return Object.fromEntries(Object.entries(input).map(([id, value]) => {
    if (!id || !plain(value)) throw new Error(`hostDocument.${name} has an invalid entry${id ? ` for ${id}` : ""}.`);
    for (const [key, setting] of Object.entries(value)) {
      if (!Object.hasOwn(shape, key)) throw new Error(`hostDocument.${name}.${id}.${key} is not supported.`);
      if (setting !== undefined && (typeof setting !== shape[key] || (typeof setting === "string" && !setting.trim()))) throw new Error(`hostDocument.${name}.${id}.${key} must be a ${shape[key] === "string" ? "nonempty string" : "boolean"}.`);
    }
    return [id, Object.fromEntries(Object.entries(value).filter(([, setting]) => setting !== undefined)) as T];
  }));
}

/** Config can choose display metadata only from the installed pack, never guess prop ownership. */
export function validateHostComponentPresentation(config: HostComponentPresentation | undefined, manifest: ComponentPackManifest): void {
  for (const [id, presentation] of Object.entries(config ?? {})) {
    const component = manifest.components.find(value => value.id === id);
    if (!component) throw new Error(`Unknown host authoring component: ${id}`);
    if (presentation.labelProp && !component.fields.some(field => field.prop === presentation.labelProp && field.schema.type === "string" && (field.editor.kind === "text" || field.editor.kind === "select"))) throw new Error(`Host authoring label ${id}.${presentation.labelProp} must name a declared textual field.`);
    if (presentation.heading && !presentation.labelProp) throw new Error(`Host authoring heading ${id} needs a labelProp.`);
  }
}
