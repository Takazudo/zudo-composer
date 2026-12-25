import { COMPOSER_PREVIEW_ROUTE_PATH } from "./route";

const MARKDOWN_PARAM = "markdown";
export const MARKDOWN_DOCUMENT_SRC = `${COMPOSER_PREVIEW_ROUTE_PATH}?${MARKDOWN_PARAM}=1`;
export const MARKDOWN_READY = "zudo-markdown-ready";
export const MARKDOWN_SHOW = "zudo-markdown-show";

export interface MarkdownShowMessage {
  type: typeof MARKDOWN_SHOW;
  markdown: string;
  theme: "light" | "dark";
}

export function isMarkdownDocument(search: string): boolean {
  return new URLSearchParams(search).has(MARKDOWN_PARAM);
}
