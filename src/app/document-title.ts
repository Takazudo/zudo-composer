import type { BreadcrumbItem } from "./chrome-context";

export const PRODUCT_TITLE = "zudo-composer";

/**
 * The authoring document title for a breadcrumb trail: the route first, then
 * what is open inside it, so browser tabs and history read
 * "Content · Journal articles: Review in small loops — zudo-composer".
 */
export function documentTitle(trail: readonly BreadcrumbItem[]): string {
  const [section, ...selection] = trail.map((item) => item.label.trim()).filter(Boolean);
  if (!section) return PRODUCT_TITLE;
  return selection.length ? `${section} · ${selection.join(": ")} — ${PRODUCT_TITLE}` : `${section} — ${PRODUCT_TITLE}`;
}
