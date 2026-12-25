import { computed, getScope, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { LiveAssetReferenceResolver } from "../../../assets/references";
import { livePageHref, livePageRequest, postLivePage, readLivePageReply } from "../../../features/delivery/live-page-protocol";
import { pinPageAssets } from "./page-assets";
import type { PreviewFrameProps, PreviewPage } from "./preview-page";

/** Draws the open page in the browser from what the editor compiled, so an edit shows as it is typed. */
export function LivePageFrame({ studio, integration, shown }: PreviewFrameProps): Child {
  const scope = getScope();
  const frame: Ref<HTMLIFrameElement> = { current: null };
  const resolver = new LiveAssetReferenceResolver(integration.assetProvider?.store);
  const loads = signal(0);
  const files = signal(0);
  const wanted = computed(() => {
    const version = studio.version.value;
    const index = version === "original" ? studio.site.original.value : studio.site.index.value;
    const page = studio.page.value;
    const route = page && index?.route(page.pathname);
    return index && page && route ? { index, version, pathname: page.pathname, title: page.title, composition: route.composition } : null;
  });
  let revision = 0;
  /** What the frame draws, or is about to. */
  let sent = "";
  let awaited: { readonly revision: number; page: Omit<PreviewPage, "document"> } | null = null;
  const show = ({ index, version, pathname }: Omit<PreviewPage, "document">) => {
    const document = frame.current?.contentDocument;
    if (document) shown.value = { document, index, version, pathname };
  };
  scope.effect(() => {
    const next = wanted.value;
    const load = loads.value;
    void files.value;
    const own = ++revision;
    if (load === 0) return;
    if (!next) { shown.value = null; return; }
    void pinPageAssets(next.composition, integration.componentProvider.catalog, resolver).then((composition) => {
      const target = frame.current?.contentWindow;
      if (own !== revision || scope.abortSignal.aborted || !target) return;
      const content = JSON.stringify([load, next.pathname, composition]);
      if (content !== sent) {
        sent = content;
        awaited = { revision: own, page: next };
        postLivePage(target, livePageRequest({ revision: own, pathname: next.pathname, title: next.title, composition }));
      } else if (awaited) awaited.page = next;
      else show(next);
    });
  });
  scope.onActivate(() => {
    const receive = (event: MessageEvent) => {
      const reply = readLivePageReply(event, frame.current?.contentWindow ?? null);
      if (reply?.type === "ready") {
        awaited = null;
        shown.value = null;
        loads.value += 1;
      } else if (reply?.type === "shown" && reply.revision === awaited?.revision) {
        const { page } = awaited;
        awaited = null;
        show(page);
      }
    };
    window.addEventListener("message", receive);
    const stopFiles = resolver.subscribeChanges(() => { files.value += 1; });
    return () => { window.removeEventListener("message", receive); stopFiles(); };
  });
  return <iframe ref={frame} class="cms-sheet__frame" title="Rendered page" src={livePageHref("/")} />;
}
