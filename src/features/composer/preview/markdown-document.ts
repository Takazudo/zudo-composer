// `/composer/preview`: the pack's Markdown component alone in a document that
// carries the host's stylesheet. The editor document itself never loads that
// stylesheet, so formatted text is shown here instead of inline.

import { getScope, h, signal, type Child, type Component, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { Keyed } from "../../../runtime";
import { MARKDOWN_READY, MARKDOWN_SHOW, type MarkdownShowMessage } from "./markdown-protocol";

export function MarkdownDocument({ component }: { component: Component<{ markdown: string }> }): Child {
  const scope = getScope();
  const markdown = signal("");
  scope.onActivate(() => {
    const receive = (event: MessageEvent<MarkdownShowMessage | null>) => {
      if (event.source !== window.parent || event.origin !== window.location.origin || event.data?.type !== MARKDOWN_SHOW) return;
      document.documentElement.setAttribute("data-theme", event.data.theme);
      markdown.value = event.data.markdown;
    };
    window.addEventListener("message", receive);
    window.parent.postMessage({ type: MARKDOWN_READY }, window.location.origin);
    return () => window.removeEventListener("message", receive);
  });
  // Pack components take plain props, so each new text remounts the renderer.
  return h(Keyed<string>, { value: markdown, by: (text: string) => text, children: (text: ReadonlySignal<string>) => h(component, { markdown: text.value }) });
}

/** Without an editor around it the document has no text to show. */
export function OpenedAlone(): Child {
  return h("main", null, h("h1", null, "Nothing to show here"), h("p", null, "The editor shows formatted text in this page. ", h("a", { href: "/" }, "Open the editor")));
}
