/**
 * One source for the hosted-demo wording: the editor's notice and guide and the
 * preview strip read it. The strip renders in the visitor document, so this
 * module must not import anything that carries an editor stylesheet.
 */
export const HOSTED_DEMO_NOTICE_TITLE = "Public demo of zudo-composer";
const OTHERWISE = "Nothing is published. Real authoring runs locally with pnpm dev.";
export const HOSTED_DEMO_NOTICE_COPY = `Edits and uploads stay in this browser. ${OTHERWISE}`;
/** For a browser that keeps nothing for a site. */
export const HOSTED_DEMO_TAB_NOTICE_COPY = `Edits and uploads last until you reload this page. ${OTHERWISE}`;
