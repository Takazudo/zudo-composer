import { getScope, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { toSignal, type MaybeSignal } from "../../components/reactive";
import type { ResolvedTheme } from "../../theme/theme";
import { activeComponentProvider } from "../composer/active-pack";
import { markdownComponent } from "../composer/markdown-component";
import { MARKDOWN_DOCUMENT_SRC, MARKDOWN_READY, MARKDOWN_SHOW, type MarkdownShowMessage } from "../composer/preview/markdown-protocol";

/**
 * The text as the configured pack renders it. A pack without a Markdown
 * component still leaves a working editor: the source is untouched and this
 * shows it as written.
 */
export function MarkdownPreview({ markdown, theme }: { markdown: MaybeSignal<string>; theme: ReadonlySignal<ResolvedTheme> }): Child {
  const source = toSignal(markdown);
  if (!markdownComponent(activeComponentProvider)) return <pre class="sg-content-markdown-editor__plain">{source}</pre>;
  return <FormattedText markdown={source} theme={theme} />;
}

/** The site's own stylesheet applies in here, so the text sits in a document of its own. */
function FormattedText({ markdown, theme }: { markdown: ReadonlySignal<string>; theme: ReadonlySignal<ResolvedTheme> }): Child {
  const scope = getScope();
  const frame: Ref<HTMLIFrameElement> = { current: null };
  const loads = signal(0);
  scope.onActivate(() => {
    const receive = (event: MessageEvent<{ type?: unknown } | null>) => {
      if (event.source === frame.current?.contentWindow && event.origin === window.location.origin && event.data?.type === MARKDOWN_READY) loads.value += 1;
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  });
  scope.effect(() => {
    const message: MarkdownShowMessage = { type: MARKDOWN_SHOW, markdown: markdown.value, theme: theme.value };
    if (loads.value > 0) frame.current?.contentWindow?.postMessage(message, window.location.origin);
  });
  return <iframe class="sg-content-markdown-editor__document" ref={frame} src={MARKDOWN_DOCUMENT_SRC} title="Formatted text" />;
}
