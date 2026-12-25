// What the site's pages refer to, for telling where a file shows that only the
// site's own code names.

import { documentReferences } from "../../../site-project/rendered/references";
import type { SiteProject } from "../../../site-project/model/types";
import { entryChanges, type HostPageSource } from "../preview/host-pages";
import type { SiteData } from "../site-data";
import type { DrawnPage } from "./file-uses";

export interface DrawnPages {
  readonly pages: readonly DrawnPage[];
  /** False when a page could not be drawn: a file that no other page names may stand there. */
  readonly complete: boolean;
}

/** A hosted server compiles the whole site for every page it draws. */
const AT_ONCE = 3;

/** Reads what every page refers to: all at once where the server can tell, else page by page. Null before the site is read. */
export function createDrawnPages(source: HostPageSource, site: Pick<SiteData, "index" | "saved" | "shown">): (signal: AbortSignal) => Promise<DrawnPages | null> {
  let last: { readonly project: SiteProject; readonly drawn: DrawnPages } | null = null;
  return async (signal) => {
    if (source.references) return { pages: await source.references(signal), complete: true };
    const index = site.index.value;
    const saved = site.saved.value;
    const project = site.shown.value;
    if (!index || !saved || !project) return null;
    if (last?.project === project) return last.drawn;

    const changes = entryChanges(saved, project);
    const waiting = index.pages.map(({ pathname }) => pathname).filter((pathname) => index.route(pathname));
    const wanted = waiting.length;
    const pages: DrawnPage[] = [];
    const draw = async () => {
      for (let pathname = waiting.shift(); pathname !== undefined; pathname = waiting.shift()) {
        const html = await source.read({ pathname, ...changes }, signal).catch(() => null);
        signal.throwIfAborted();
        if (html !== null) pages.push({ pathname, references: documentReferences(html, pathname) });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, draw));
    const drawn = { pages, complete: pages.length === wanted };
    if (drawn.complete) last = { project, drawn };
    return drawn;
  };
}
