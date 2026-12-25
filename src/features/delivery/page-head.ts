import type { HeadTag } from "../../site-project/page-head";

const MANAGED = "data-page-head";

/** Makes a page's metadata the head of the document that shows it, replacing what the previous page put there. */
export function applyPageHead(document: Document, tags: readonly HeadTag[]): void {
  for (const element of document.head.querySelectorAll(`[${MANAGED}]`)) element.remove();
  for (const tag of tags) {
    if (tag.tag === "title") { document.title = tag.text; continue; }
    const element = document.createElement(tag.tag);
    element.setAttribute(MANAGED, "");
    if (tag.tag === "link") { element.setAttribute("rel", tag.rel); element.setAttribute("href", tag.href); }
    else { element.setAttribute(tag.attribute, tag.key); element.setAttribute("content", tag.content); }
    document.head.append(element);
  }
}
