import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import { parsePageMetadata, parseSiteHead, type PageMetadataBinding, type SiteHead } from "./page-metadata";
import { parseRenderCapabilities, type RenderCapabilities } from "./render-capabilities";
/** How authors read the host's components, by component id. */
export type HostComponentPresentation = Record<string, {
  /** What the component is called, in place of the pack's title. */
  name?: string;
  /** What the spot on the page where it stands is called, such as "Prices". `{section}` stands for the name of the section around it. */
  place?: string;
  /** By prop, what the spot of one of its texts is called, such as the note under the prices. */
  propPlaces?: Record<string, string>;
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
  /** Ids of the Content types in the order authors find them. Types left out follow by id. */
  typeOrder?: readonly string[];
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
  for (const key of Object.keys(input)) if (!["module", "rendererId", "rendererVersion", "publicDir", "jsxImportSource", "componentPresentation", "entryPresentation", "listOrder", "typeOrder", "site", "pageMetadata", "capabilities"].includes(key)) throw new Error(`hostDocument.${key} is not supported.`);
  for (const key of ["module", "rendererId", "rendererVersion"]) {
    if (typeof input[key] !== "string" || !input[key].trim() || input[key] !== input[key].trim()) throw new Error(`hostDocument.${key} must be a nonempty unpadded string.`);
  }
  if (!/^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:\/[A-Za-z0-9._~-]+)*$/u.test(input.module as string)
    || (input.module as string).split("/").includes("src")) throw new Error("hostDocument.module must be a public package module specifier.");
  if (input.jsxImportSource !== undefined && (typeof input.jsxImportSource !== "string" || !/^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:\/[A-Za-z0-9._~-]+)*$/u.test(input.jsxImportSource))) throw new Error("hostDocument.jsxImportSource must be a package module specifier.");
  if (input.publicDir !== undefined && (typeof input.publicDir !== "string" || !input.publicDir || input.publicDir !== input.publicDir.trim() || input.publicDir.startsWith("/") || input.publicDir.includes("\\") || input.publicDir.split("/").some(part => !part || part === "." || part === ".."))) throw new Error("hostDocument.publicDir must be an explicit directory inside the host root.");
  const componentPresentation = presentation<HostComponentPresentation[string]>(input.componentPresentation, "componentPresentation", { name: "string", place: "string", propPlaces: "record", labelProp: "string", heading: "boolean", transparent: "boolean" });
  const entryPresentation = presentation<{ title?: string; subtitle?: string }>(input.entryPresentation, "entryPresentation", { title: "string", subtitle: "string" });
  const listOrder = parseListOrder(input.listOrder);
  const typeOrder = input.typeOrder === undefined ? undefined : typeIds(input.typeOrder, "hostDocument.typeOrder");
  const capabilities = parseRenderCapabilities(input.capabilities);
  const site = parseSiteHead(input.site), pageMetadata = parsePageMetadata(input.pageMetadata);
  return { ...(capabilities === undefined ? {} : { capabilities }), ...(componentPresentation === undefined ? {} : { componentPresentation }), ...(entryPresentation === undefined ? {} : { entryPresentation }), ...(listOrder === undefined ? {} : { listOrder }), ...(typeOrder === undefined ? {} : { typeOrder }), ...(site === undefined ? {} : { site }), ...(pageMetadata === undefined ? {} : { pageMetadata }), module: input.module as string, rendererId: input.rendererId as string, rendererVersion: input.rendererVersion as string, ...(input.jsxImportSource === undefined ? {} : { jsxImportSource: input.jsxImportSource as string }), ...(input.publicDir === undefined ? {} : { publicDir: input.publicDir as string }) };
}

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function parseListOrder(input: unknown): HostListOrder | undefined {
  if (input === undefined) return undefined;
  if (!plain(input)) throw new Error("hostDocument.listOrder must be a plain record.");
  return Object.fromEntries(Object.entries(input).map(([page, types]) => [page, typeIds(types, `hostDocument.listOrder.${page}`)]));
}

function typeIds(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value) || !value.length || new Set(value).size !== value.length || value.some((type) => typeof type !== "string" || !type || type !== type.trim())) throw new Error(`${path} must list each Content type id once.`);
  return [...value as string[]];
}

const text = (value: unknown) => typeof value === "string" && value.trim() !== "";
const SETTINGS = {
  string: { name: "a nonempty string", valid: text },
  boolean: { name: "a boolean", valid: (value: unknown) => typeof value === "boolean" },
  record: { name: "a record of nonempty strings", valid: (value: unknown) => plain(value) && Object.values(value).every(text) },
};

function presentation<T extends object>(input: unknown, name: string, shape: Readonly<Record<string, "string" | "boolean" | "record">>): Record<string, T> | undefined {
  if (input === undefined) return undefined;
  if (!plain(input)) throw new Error(`hostDocument.${name} must be a plain record.`);
  return Object.fromEntries(Object.entries(input).map(([id, value]) => {
    if (!id || !plain(value)) throw new Error(`hostDocument.${name} has an invalid entry${id ? ` for ${id}` : ""}.`);
    for (const [key, setting] of Object.entries(value)) {
      if (!Object.hasOwn(shape, key)) throw new Error(`hostDocument.${name}.${id}.${key} is not supported.`);
      if (setting !== undefined && !SETTINGS[shape[key]].valid(setting)) throw new Error(`hostDocument.${name}.${id}.${key} must be ${SETTINGS[shape[key]].name}.`);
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
    for (const prop of Object.keys(presentation.propPlaces ?? {})) if (!component.fields.some(field => field.prop === prop)) throw new Error(`Host authoring place ${id}.${prop} must name a declared field.`);
    if (presentation.heading && !presentation.labelProp) throw new Error(`Host authoring heading ${id} needs a labelProp.`);
  }
}
