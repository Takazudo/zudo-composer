// Where a file shows: the pages and Entries whose Content, metadata or
// components name it. It reads the project the preview draws, unsaved edits
// included, so it is not what decides whether a file may be thrown away.

import type { JsonObject, JsonValue } from "@zudo-composer/component-contract";
import type { SiteFile } from "../../../assets";
import { assetDownloadBlocks } from "../../../assets/integration/download";
import { assetAuthoringUrl } from "../../../assets/model";
import { libraryKey, siteKey } from "../../../features/assets/files";
import { entryKey } from "../entry-refs";
import type { PlaceNames } from "../place-names";
import { readablePath } from "../readable-path";
import type { Placement, SiteIndex } from "../site-index";

export type UseTarget =
  | { readonly kind: "entry"; readonly entry: string; readonly fieldId: string; readonly place?: Pick<Placement, "pathname" | "label"> }
  | { readonly kind: "metadata"; readonly pathname: string }
  /** Something on the page that only source code changes. */
  | { readonly kind: "component"; readonly pathname: string; readonly nodeId?: string };

export interface FileUse {
  readonly id: string;
  /** The page, or the Entry while no page shows it. */
  readonly title: string;
  readonly detail: string;
  readonly target: UseTarget;
  /** The use names exactly this version. */
  readonly versionId?: string;
  /** The version stands in a text or in source code, so the use keeps it when the file is replaced. */
  readonly fixed?: true;
}

/** The files the markup of one drawn page refers to, and the components in whose markup each stands. */
export interface DrawnPage {
  readonly pathname: string;
  readonly references: readonly { readonly path: string; readonly nodes: readonly string[] }[];
}

/** A file of the library, with every address it can be named by. */
export interface StoredFile {
  readonly id: string;
  readonly versions: readonly { readonly id: string; readonly url: string }[];
}

interface NamedFile {
  readonly key: string;
  readonly versionId?: string;
  /** The version is part of a text. */
  readonly written?: true;
}

/** A root-relative address inside a text, such as Markdown or a list of image sizes. */
const ADDRESS = /(?:^|[\s"'(=,])(\/[^\s"'()<>,?#]+)/g;
const decoded = (path: string) => { try { return decodeURIComponent(path); } catch { return path; } };

/** Finds the files a value names, in whatever form Content or a component names one. */
export function fileFinder(providerId: string, stored: readonly StoredFile[], site: readonly SiteFile[]): (value: unknown) => readonly NamedFile[] {
  const byAddress = new Map<string, NamedFile[]>();
  const at = (address: string, file: NamedFile) => byAddress.set(address, [...byAddress.get(address) ?? [], file]);
  for (const { id, versions } of stored) {
    const key = libraryKey(id);
    at(assetAuthoringUrl(id), { key });
    for (const version of versions) { at(assetAuthoringUrl(id, version.id), { key, versionId: version.id }); at(version.url, { key, versionId: version.id }); }
  }
  for (const file of site) at(decoded(file.url), { key: siteKey(file.path) });
  return (value) => {
    const found = new Map<string, NamedFile>();
    const add = (file: NamedFile) => {
      const id = `${file.key}\0${file.versionId ?? ""}`;
      if (!file.written || !found.has(id)) found.set(id, file);
    };
    const inText = ({ key, versionId }: NamedFile) => add({ key, ...(versionId === undefined ? {} : { versionId, written: true }) });
    const own = (part: object): NamedFile | undefined => {
      const { providerId: provider, assetId, versionId } = part as Record<string, unknown>;
      return provider === providerId && typeof assetId === "string" ? { key: libraryKey(assetId), ...(typeof versionId === "string" ? { versionId } : {}) } : undefined;
    };
    const visit = (part: unknown): void => {
      if (typeof part === "string") {
        // A whole address may hold characters that end one inside a text.
        const whole = byAddress.get(decoded(part.trim()));
        if (whole) { whole.forEach(inText); return; }
        for (const [, address] of part.matchAll(ADDRESS)) for (const file of byAddress.get(decoded(address!)) ?? []) inText(file);
        for (const { block } of assetDownloadBlocks(part)) { const file = block && own(block.use.asset); if (file) inText(file); }
      } else if (Array.isArray(part)) part.forEach(visit);
      else if (part !== null && typeof part === "object") {
        const file = own(part);
        if (file) add(file); else Object.values(part).forEach(visit);
      }
    };
    visit(value);
    return [...found.values()];
  };
}

/** `value` with each pin on one version of a file moved to another; the same value when it has none. */
export function movePins(value: JsonValue, file: { readonly providerId: string; readonly assetId: string }, from: string, to: string): JsonValue {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const next = value.map((item) => movePins(item, file, from, to));
    return next.some((item, at) => item !== value[at]) ? next : value;
  }
  const part = value as JsonObject;
  if (part.providerId === file.providerId && part.assetId === file.assetId) return part.versionId === from ? { ...part, versionId: to } : value;
  const next = Object.fromEntries(Object.entries(part).map(([key, item]) => [key, movePins(item, file, from, to)]));
  return Object.entries(next).some(([key, item]) => item !== part[key]) ? next : value;
}

export interface FileUsesInput {
  readonly index: SiteIndex;
  readonly names: Pick<PlaceNames, "title">;
  readonly providerId: string;
  readonly stored: readonly StoredFile[];
  readonly site: readonly SiteFile[];
  /** Pages a host drew by itself: its components may name a site file that no Content or property does. */
  readonly drawn?: readonly DrawnPage[];
}

/** Every use of every file, by file key, in the order of the site's pages. */
export function findFileUses({ index, names, providerId, stored, site, drawn = [] }: FileUsesInput): ReadonlyMap<string, readonly FileUse[]> {
  const find = fileFinder(providerId, stored, site);
  const uses = new Map<string, Map<string, FileUse>>();
  const add = ({ key, versionId, written }: NamedFile, use: Omit<FileUse, "id" | "versionId" | "fixed">) => {
    const id = [use.target.kind, use.title, use.detail, versionId ?? ""].join("\0");
    const own = uses.get(key) ?? new Map<string, FileUse>();
    if (!own.has(id)) own.set(id, { id, ...use, ...(versionId === undefined ? {} : { versionId, ...(written || use.target.kind === "component" ? { fixed: true } : {}) }) });
    uses.set(key, own);
  };
  const order = new Map(index.pages.map(({ pathname }, at) => [pathname, at]));
  const pageTitle = (pathname: string) => index.page(pathname)?.title ?? readablePath(pathname);

  /** What each Entry's fields name, so a component that shows such a field is not listed a second time. */
  const inContent = new Map<string, ReadonlyMap<string, readonly NamedFile[]>>();
  for (const type of index.types) for (const key of type.entries) {
    const info = index.entry(key)!;
    const own = new Map<string, readonly NamedFile[]>();
    for (const field of type.model.document.fields) {
      const named = find(info.record.values[field.id]);
      if (!named.length) continue;
      own.set(field.id, named);
      const places = info.placements.filter((place) => place.fields.includes(field.id));
      const described = index.pages.filter(({ metadata }) => metadata?.ogImage === field.id && entryKey(metadata) === key);
      for (const file of named) {
        for (const place of places) add(file, { title: pageTitle(place.pathname), detail: `${field.label} · ${readablePath(place.pathname)}`, target: { kind: "entry", entry: key, fieldId: field.id, place } });
        for (const page of described) add(file, { title: page.title, detail: `Social image · ${readablePath(page.pathname)}`, target: { kind: "metadata", pathname: page.pathname } });
        if (!places.length && !described.length) add(file, { title: info.title, detail: `${field.label} · ${type.name}`, target: { kind: "entry", entry: key, fieldId: field.id } });
      }
    }
    if (own.size) inContent.set(key, own);
  }

  const drawnPages = new Map(drawn.map((page) => [page.pathname, page]));
  for (const { pathname } of index.pages) {
    const shownByField = new Map<string, Set<string>>();
    for (const { entry, placement } of index.placementsOn(pathname)) for (const { fields } of placement.areas) for (const { fieldId, nodeId } of fields) {
      const shown = shownByField.get(nodeId) ?? new Set();
      for (const { key } of inContent.get(entry)?.get(fieldId) ?? []) shown.add(key);
      shownByField.set(nodeId, shown);
    }
    const nodes = index.nodes(pathname);
    const point = (file: NamedFile, nodeId: string | undefined) => {
      const node = nodeId === undefined ? undefined : nodes.node(nodeId);
      const place = readablePath(pathname);
      add(file, { title: pageTitle(pathname), detail: node ? `${names.title(node)} · ${place}` : place, target: { kind: "component", pathname, ...(nodeId === undefined ? {} : { nodeId }) } });
    };
    for (const node of nodes.all) for (const file of find(node.props)) if (!shownByField.get(node.renderedNodeId)?.has(file.key)) point(file, node.renderedNodeId);
    for (const { path, nodes: around } of drawnPages.get(pathname)?.references ?? []) for (const file of find(path)) {
      if (!file.key.startsWith("site:") || around.some((id) => shownByField.get(id)?.has(file.key))) continue;
      if (around.length) for (const id of around) point(file, id); else point(file, undefined);
    }
  }
  const at = ({ target }: FileUse) => order.get(target.kind === "entry" ? target.place?.pathname ?? "" : target.pathname) ?? order.size;
  return new Map([...uses].map(([key, own]) => [key, [...own.values()].sort((left, right) => at(left) - at(right))]));
}
