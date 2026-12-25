// A page the site drew, running in a frame of its own: its scripts and styles
// load as they would for a visitor, under the visitor's address.

import { createPagePatcher, type PagePatcher } from "./page-patch";

/** A stylesheet that takes longer than this no longer holds the page back. */
const READY_MS = 4000;

const loaded = (link: HTMLLinkElement) => new Promise<void>((done) => {
  if (link.sheet) { done(); return; }
  for (const type of ["load", "error"]) link.addEventListener(type, () => done(), { once: true });
});

export interface LoadedPage extends PagePatcher { readonly frame: HTMLIFrameElement }

/**
 * Loads `html` as the page at `pathname` in a new frame, which stays hidden
 * until the caller shows it. A fresh frame for every page keeps them out of
 * the browser's history. `drawing` is the same HTML, parsed.
 */
export async function loadPageFrame(holder: HTMLElement, html: string, drawing: Document, pathname: string, signal: AbortSignal): Promise<LoadedPage> {
  const frame = document.createElement("iframe");
  frame.className = "cms-sheet__frame cms-sheet__frame--waiting";
  frame.title = "Rendered page";
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
  holder.append(frame);
  const page = frame.contentDocument!;
  page.open();
  // Before anything in the page runs: its scripts and links read the address.
  frame.contentWindow!.history.replaceState(null, "", pathname);
  const parsed = new Promise<void>((done) => page.addEventListener("DOMContentLoaded", () => done(), { once: true }));
  let patcher: PagePatcher | undefined;
  // The page is whole now, and its deferred scripts run next.
  const whole = () => { if (page.readyState !== "loading") patcher ??= createPagePatcher(page, drawing); };
  page.addEventListener("readystatechange", whole);
  page.write(html);
  page.close();
  whole();
  const ready = parsed.then(() => Promise.all([...page.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].map(loaded)));
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, READY_MS);
    const done = () => { clearTimeout(timer); resolve(); };
    void ready.then(done);
    signal.addEventListener("abort", done, { once: true });
  });
  if (signal.aborted) { frame.remove(); signal.throwIfAborted(); }
  return { frame, patch: (after) => patcher?.patch(after) ?? false };
}
