// @ts-check
// The smallest trusted host document renderer: the page's title, then a
// section with the texts of every component the page is made of.
/** @param {unknown} value */
const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll("\"", "&quot;");

/** @param {{ route: { displayTitle: string }, targets: Array<{ renderedNodeId: string, props: Record<string, unknown> }>, purpose: string }} input */
export async function renderDocument({ route, targets, purpose }) {
  const sections = targets.map(({ renderedNodeId, props }) => {
    const mark = purpose === "preview" ? ` data-composer-target="${escape(renderedNodeId)}"` : "";
    const texts = Object.values(props).filter((value) => typeof value === "string" && value !== "");
    return `<section${mark}>${texts.map((text) => `<p>${escape(text)}</p>`).join("")}</section>`;
  });
  const title = escape(route.displayTitle);
  return `<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${title}</h1>${sections.join("")}</body></html>`;
}
