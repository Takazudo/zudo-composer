// @ts-check
// The smallest trusted host document renderer: one heading per saved page.
/** @param {string | number} value */
const escape = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll("\"", "&quot;");

/** @param {{ targets: Array<{ renderedNodeId: string }>, purpose: string }} input */
export async function renderDocument({ targets, purpose }) {
  const target = targets[0];
  const mark = purpose === "preview" && target ? ` data-composer-target="${escape(target.renderedNodeId)}"` : "";
  return `<html><head><title>Source host</title></head><body><h1${mark}>Source host page</h1></body></html>`;
}
