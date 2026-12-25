// Shared by the hosted asset server and the hosted editor, which must not bundle the server.
/** Wire names: identical to the dev server's, so the app's file-provider asset store talks to either. */
export const HOSTED_ASSET_HEADERS = Object.freeze({
  capability: "x-zudo-composer-capability",
  operation: "x-zudo-composer-asset-operation",
  fileName: "x-zudo-composer-asset-file-name",
  recordId: "x-zudo-composer-asset-record-id",
  metadata: "x-zudo-composer-asset-metadata",
});
