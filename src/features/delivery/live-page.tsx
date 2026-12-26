import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import { computed, flush, getScope, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import type { CompositionNode } from "../../composer/model/types";
import { Keyed } from "../../runtime";
import { LIVE_PAGE_BASE, livePageHref, postLivePage, readLivePageRequest, type LivePageRequest } from "./live-page-protocol";
import { followDeliveryLinks } from "./routing";
import { deliveryTree, LiveDeliveryRuntime } from "./runtime";

/** Names the compiled node each element was drawn for, as a server-rendered preview does. */
export const TARGET_ATTRIBUTE = "data-composer-target";

/** Which of a node's own `<details>` stood open when it was last drawn, by page and node. */
const opened = new Map<string, readonly boolean[]>();
const parts = (roots: readonly Element[]) => roots.flatMap((root) => [...(root instanceof HTMLDetailsElement ? [root] : []), ...root.querySelectorAll("details")]);

// Comments bracket what one node drew: neither the layout nor a selector sees them.
const OPENS = "composer-node ";
const CLOSES = "/composer-node";

/** The innermost node whose brackets stand around an element. */
function nodeAround(element: Element): string | undefined {
  let closed = 0;
  for (let at = element.previousSibling; at; at = at.previousSibling) {
    if (!(at instanceof Comment)) continue;
    if (at.data === CLOSES) closed += 1;
    else if (at.data.startsWith(OPENS) && closed-- === 0) return at.data.slice(OPENS.length);
  }
  return undefined;
}

/** Names what a component draws later, such as Markdown once it is formatted. */
const drawnLater = new MutationObserver((changes) => {
  for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
    const id = node instanceof Element && !node.hasAttribute(TARGET_ATTRIBUTE) ? nodeAround(node) : undefined;
    if (id !== undefined) (node as Element).setAttribute(TARGET_ATTRIBUTE, id);
  }
});

/**
 * Marks every root element of one node. A component draws no element of its own
 * here: two empty elements bracket its output and become comments before the
 * browser paints. An element that a child drew keeps the child's name.
 */
function MarkedNode({ id, children }: { id: string; children: Child }): Child {
  const scope = getScope();
  const start: Ref<HTMLElement> = { current: null };
  const end: Ref<HTMLElement> = { current: null };
  const place = `${window.location.pathname} ${id}`;
  let roots: Element[] = [];
  scope.onActivate(() => {
    const [from, to] = [document.createComment(`${OPENS}${id}`), document.createComment(CLOSES)];
    start.current!.replaceWith(from);
    end.current!.replaceWith(to);
    for (let node = from.nextSibling; node && node !== to; node = node.nextSibling) {
      if (!(node instanceof Element)) continue;
      roots.push(node);
      if (!node.hasAttribute(TARGET_ATTRIBUTE)) node.setAttribute(TARGET_ATTRIBUTE, id);
    }
    drawnLater.observe(from.parentNode!, { childList: true });
    const kept = opened.get(place);
    const now = parts(roots);
    if (kept?.length === now.length) now.forEach((part, index) => { part.open = kept[index]!; });
    return () => { from.remove(); to.remove(); };
  });
  scope.onCleanup(() => {
    const now = parts(roots);
    if (now.length > 0) opened.set(place, now.map((part) => part.open));
    roots = [];
  });
  return <><i hidden ref={start} />{children}<i hidden ref={end} /></>;
}

const markNode = (rendered: Child, node: CompositionNode): Child => <MarkedNode id={node.id}>{rendered}</MarkedNode>;

/** One page of the working site, drawn again as the editor changes it. */
export function LivePage({ pack }: { pack: TrustedComponentPack }): Child {
  const page = signal<LivePageRequest | null>(null);
  const content: Ref<HTMLElement> = { current: null };
  const drawn = computed(() => {
    const shown = page.value;
    return { key: shown?.pathname ?? "", root: shown && deliveryTree(shown.composition, pack) };
  });
  getScope().onActivate(() => {
    const editor = window.parent;
    const receive = (event: MessageEvent) => {
      const next = readLivePageRequest(event, editor);
      if (!next) return;
      const moved = page.value !== null && page.value.pathname !== next.pathname;
      page.value = next;
      window.history.replaceState(null, "", livePageHref(next.pathname));
      document.title = next.title;
      void flush().then(() => {
        if (moved) window.scrollTo(0, 0);
        postLivePage(editor, { type: "shown", revision: next.revision });
      });
    };
    window.addEventListener("message", receive);
    const stopLinks = content.current ? followDeliveryLinks(content.current, LIVE_PAGE_BASE) : () => {};
    postLivePage(editor, { type: "ready" });
    return () => { window.removeEventListener("message", receive); stopLinks(); };
  });
  return (
    <div class="site-root">
      <a class="site-root__skip" href="#main-content">Skip to main content</a>
      <main ref={content} class="site-root__main" id="main-content" tabindex={-1}>
        <Keyed value={drawn} by={({ key, root }) => (root ? key : `${key}#none`)}>{(current) => {
          const first = current.value.root;
          if (!first) return current.value.key ? <div class="site-delivery__component-error" role="status">This page template could not be verified.</div> : null;
          return <LiveDeliveryRuntime root={computed(() => current.value.root ?? first)} pack={pack} basePath={LIVE_PAGE_BASE} decorateNode={markNode} />;
        }}</Keyed>
      </main>
    </div>
  );
}
