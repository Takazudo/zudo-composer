// Node-only trusted host document helpers. The browser entry must never import this module.
export { createPackDocumentRenderer, renderPackDocument, type PackDocumentOptions } from "../host-document/pack-document.js";
export type { HostDocumentRenderer, HostDocumentRenderInput, HostDocumentTarget } from "../host-document/types.js";
