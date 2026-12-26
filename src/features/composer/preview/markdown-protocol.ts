export const MARKDOWN_DOCUMENT_SRC = "/composer/preview";
export const MARKDOWN_READY = "zudo-markdown-ready";
export const MARKDOWN_SHOW = "zudo-markdown-show";

export interface MarkdownShowMessage {
  type: typeof MARKDOWN_SHOW;
  markdown: string;
  theme: "light" | "dark";
}
