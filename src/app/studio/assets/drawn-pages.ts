// What the site's pages refer to, for telling where a file shows that only the
// site's own code names.

import { documentReferences } from "../../../site-project/rendered/references";
import type { SiteProject } from "../../../site-project/model/types";
import { visitorPath, type SiteHead } from "../../../site-project/page-head";
import { drawsSavedOnly, entryChanges, type EntryChanges, type HostPageSource } from "../preview/host-pages";
import type { SiteData } from "../site-data";
import type { DrawnPage } from "./file-uses";

export interface DrawnPages {
  readonly pages: readonly DrawnPage[];
  /** False while a page that visitors can open is missing: a file that no other page names may stand there. */
  readonly complete: boolean;
}

/** A hosted server compiles the whole site for every page it draws. */
const AT_ONCE = 3;

/** Reads what every page refers to: all at once where the server can tell, else page by page. Null before the site is read. */
export function createDrawnPages(source: HostPageSource, site: Pick<SiteData, "index" | "saved" | "shown">, head?: SiteHead): (signal: AbortSignal) => Promise<DrawnPages | null> {
  let overlays = true;
  /** The pages of one state of the site, kept when a read is broken off. */
  let kept: { readonly project: SiteProject; readonly pages: Map<string, DrawnPage> } | null = null;

  const draw = async (pathname: string, changes: EntryChanges, signal: AbortSignal) => {
    if (overlays) {
      try { return await source.read({ pathname, ...changes }, signal); }
      catch (cause) { if (!drawsSavedOnly(cause)) throw cause; overlays = false; }
    }
    return source.read({ pathname, entries: [], without: [] }, signal);
  };

  return async (signal) => {
    if (source.references) return { pages: await source.references(signal), complete: true };
    const index = site.index.value;
    const saved = site.saved.value;
    const project = site.shown.value;
    if (!index || !saved || !project) return null;
    if (kept?.project !== project) kept = { project, pages: new Map() };
    const { pages } = kept;
    const changes = entryChanges(saved, project);
    const open = index.pages.map(({ pathname }) => pathname).filter((pathname) => index.route(pathname));
    const waiting = open.filter((pathname) => !pages.has(pathname));
    const work = async () => {
      for (let pathname = waiting.shift(); pathname !== undefined; pathname = waiting.shift()) {
        const html = await draw(pathname, changes, signal).catch(() => undefined);
        signal.throwIfAborted();
        if (html !== undefined) pages.set(pathname, { pathname, references: html === null ? [] : documentReferences(html, visitorPath(pathname, head)) });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    return { pages: [...pages.values()], complete: open.every((pathname) => pages.has(pathname)) };
  };
}
