/// <reference path="../pack-config.d.ts" />
import { mountOwned } from "../../../runtime";
import ComposerPreviewApp from "./preview-app";
import { activeComponentProvider } from "../active-pack";
import { markdownComponent } from "../markdown-component";
import { MarkdownDocument } from "./markdown-document";
import { isMarkdownDocument } from "./markdown-protocol";
import "virtual:zudo-composer-host-styles";
import "./preview.css";

export function mountComposerPreview(root: Element): void {
  const markdown = isMarkdownDocument(window.location.search) ? markdownComponent(activeComponentProvider) : undefined;
  if (markdown) {
    document.documentElement.setAttribute("data-composer-markdown-doc", "");
    mountOwned(MarkdownDocument, { component: markdown }, { parent: root, name: "MarkdownDocument" });
    return;
  }
  document.documentElement.setAttribute("data-composer-preview-doc", "");
  mountOwned(ComposerPreviewApp, { provider: activeComponentProvider }, { parent: root, name: "ComposerPreviewApp" });
}
