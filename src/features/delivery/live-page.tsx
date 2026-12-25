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

/**
 * Marks every root element of one node. A component draws no element of its own
 * here: two empty elements bracket its output and leave before the browser
 * paints. An element that a child drew keeps the child's name.
 */
function MarkedNode({ id, children }: { id: string; children: Child }): Child {
  const scope = getScope();
  const start: Ref<HTMLElement> = { current: null };
  const end: Ref<HTMLElement> = { current: null };
  const place = `${window.location.pathname} ${id}`;
  let roots: Element[] = [];
  scope.onActivate(() => {
    for (let node = start.current?.nextSibling; node && node !== end.current; node = node.nextSibling) {
      if (!(node instanceof Element)) continue;
      roots.push(node);
      if (!node.hasAttribute(TARGET_ATTRIBUTE)) node.setAttribute(TARGET_ATTRIBUTE, id);
    }
    start.current?.remove();
    end.current?.remove();
    const kept = opened.get(place);
    const now = parts(roots);
    if (kept?.length === now.length) now.forEach((part, index) => { part.open = kept[index]!; });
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
