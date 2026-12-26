/// <reference path="../pack-config.d.ts" />
import { mountOwned } from "../../../runtime";
import { activeComponentProvider } from "../active-pack";
import { markdownComponent } from "../markdown-component";
import { MarkdownDocument, OpenedAlone } from "./markdown-document";
import "virtual:zudo-composer-host-styles";
import "./preview.css";

export function mountComposerPreview(root: Element): void {
  document.documentElement.setAttribute("data-composer-markdown-doc", "");
  const component = window.parent === window ? undefined : markdownComponent(activeComponentProvider);
  if (component) mountOwned(MarkdownDocument, { component }, { parent: root, name: "MarkdownDocument" });
  else mountOwned(OpenedAlone, {}, { parent: root, name: "OpenedAlone" });
}
