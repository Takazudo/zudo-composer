import { beforeAll, describe, expect, it, vi } from "vitest";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import { Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { compileSiteProject, type SiteCompiledRouteComposition } from "../../../site-project/compiler";
import { render, settle, waitFor } from "../../../test/render";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { activeComponentProvider } from "../../composer/active-pack";
import { LivePage } from "../live-page";
import { isLivePageFrame, livePageHref, livePageRequest, readLivePageReply, type LivePageReply } from "../live-page-protocol";

const routes = new Map<string, SiteCompiledRouteComposition>();
beforeAll(async () => {
  const { project, lock } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
  const compiled = await compileSiteProject(project, { componentCatalog: activeComponentProvider.catalog, assetLock: lock });
  if (compiled.status !== "ready") throw new Error("fixture blocked");
  for (const route of compiled.build.routes) routes.set(route.pathname, route.composition);
});

/** A page whose sections fold, which no component of the pack does by itself. */
const folding: TrustedComponentPack = {
  ...activeComponentProvider.pack,
  runtime: { ...activeComponentProvider.pack.runtime, components: { ...activeComponentProvider.pack.runtime.components,
    "ui.stack": { ...activeComponentProvider.pack.runtime.components["ui.stack"]!, component: ({ children }: { children?: Child }) => <details><summary>More</summary>{children}</details> },
  } },
};

/** jsdom's window is its own parent, so the page hears itself as its editor. */
async function openPage(pack = activeComponentProvider.pack) {
  const replies: LivePageReply[] = [];
  const listen = (event: MessageEvent) => {
    Object.defineProperty(event, "source", { value: window });
    Object.defineProperty(event, "origin", { value: window.location.origin });
    const reply = readLivePageReply(event, window);
    if (reply) replies.push(reply);
  };
  window.addEventListener("message", listen, { capture: true });
  const view = render(<LivePage pack={pack} />);
  await waitFor(() => expect(replies).toEqual([expect.objectContaining({ type: "ready" })]));
  let revision = 0;
  return {
    root: view.container,
    async show(pathname: string, composition: SiteCompiledRouteComposition, title = pathname) {
      revision += 1;
      const sent = revision;
      const event = new MessageEvent("message", { data: livePageRequest({ revision: sent, pathname, title, composition }), origin: window.location.origin });
      window.dispatchEvent(event);
      await waitFor(() => expect(replies).toContainEqual(expect.objectContaining({ type: "shown", revision: sent })));
      await settle();
    },
    close: () => { window.removeEventListener("message", listen, { capture: true }); view.unmount(); },
  };
}

const marked = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>("[data-composer-target]")];

describe("live page frame", () => {
  it("is told apart from a preview opened in its own tab", () => {
    const frame = (parent: boolean, href: string) => {
      const view = { location: new URL(href, "http://localhost") } as unknown as { parent: unknown };
      view.parent = parent ? {} : view;
      return isLivePageFrame(view as unknown as Window);
    };
    expect(livePageHref("/")).toBe("/website-preview#live");
    expect(livePageHref("/about")).toBe("/website-preview/about#live");
    expect(frame(true, "/website-preview/about#live")).toBe(true);
    expect(frame(false, "/website-preview/about#live")).toBe(false);
    expect(frame(true, "/website-preview/about")).toBe(false);
  });

  it("names the compiled node of every element without leaving elements of its own", async () => {
    const page = await openPage();
    await page.show("/about", routes.get("/about")!, "About us");
    expect(document.title).toBe("About us");
    expect(window.location.pathname + window.location.hash).toBe("/website-preview/about#live");
    const ids = new Set(marked(page.root).map((element) => element.dataset.composerTarget));
    const { document: own, linkedSource } = routes.get("/about")!;
    expect(ids).toContain(own.root[0]!.id);
    expect(ids).toContain(linkedSource!.document.root[0]!.id);
    expect(page.root.querySelectorAll("i[hidden]")).toHaveLength(0);
    page.close();
  });

  it("names what a component draws later, such as Markdown once it is formatted", async () => {
    let finish!: () => void;
    const late: TrustedComponentPack = {
      ...activeComponentProvider.pack,
      runtime: { ...activeComponentProvider.pack.runtime, components: { ...activeComponentProvider.pack.runtime.components,
        "ui.prose-md": { ...activeComponentProvider.pack.runtime.components["ui.prose-md"]!, component: () => {
          const ready = signal(false);
          finish = () => { ready.value = true; };
          return <Show when={ready} fallback={() => <pre class="late">raw</pre>}>{() => <div class="late">formatted</div>}</Show>;
        } },
      } },
    };
    const page = await openPage(late);
    await page.show("/about", routes.get("/about")!);
    const name = page.root.querySelector<HTMLElement>("pre.late")!.dataset.composerTarget;
    expect(name).toBeTruthy();
    finish(); await settle();
    const drawn = page.root.querySelector<HTMLElement>("div.late")!;
    expect(drawn.dataset.composerTarget).toBe(name);
    expect(marked(page.root).filter((element) => element.dataset.composerTarget === name)).toEqual([drawn]);
    page.close();
  });

  it("draws again only the part whose values changed", async () => {
    const page = await openPage();
    const before = structuredClone(routes.get("/services")!);
    await page.show("/services", before);
    const kept = new Map(marked(page.root).map((element) => [element.dataset.composerTarget!, element]));
    const after = structuredClone(before);
    const texts = (nodes: typeof after.document.root): typeof after.document.root => nodes.flatMap((node) => [node, ...Object.values(node.slots).flatMap(texts)]);
    const heading = texts(after.document.root).find((node) => typeof node.props.children === "string")!;
    heading.props = { ...heading.props, children: "Changed while typing" };
    await page.show("/services", after);
    expect(page.root).toHaveTextContent("Changed while typing");
    const now = new Map(marked(page.root).map((element) => [element.dataset.composerTarget!, element]));
    expect([...now.keys()]).toEqual([...kept.keys()]);
    expect([...now].filter(([id, element]) => kept.get(id) !== element).map(([id]) => id)).toEqual([heading.id]);
    page.close();
  });

  it("keeps folded parts as the reader left them when their own text is drawn again", async () => {
    const page = await openPage(folding);
    const composition = structuredClone(routes.get("/services")!);
    await page.show("/services", composition);
    const [fold] = page.root.querySelectorAll("details");
    fold!.open = true;
    const next = structuredClone(composition);
    const walk = (nodes: typeof next.document.root): typeof next.document.root => nodes.flatMap((node) => [node, ...Object.values(node.slots).flatMap(walk)]);
    const stack = walk(next.linkedSource!.document.root).find(({ componentId }) => componentId === "ui.stack")!;
    stack.props = { ...stack.props, gap: stack.props.gap === "lg" ? "md" : "lg" };
    await page.show("/services", next);
    const [redrawn] = page.root.querySelectorAll("details");
    expect(redrawn).not.toBe(fold);
    expect(redrawn!.open).toBe(true);
    page.close();
  });

  it("starts another page at its top", async () => {
    const page = await openPage();
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    await page.show("/services", routes.get("/services")!);
    expect(scroll).not.toHaveBeenCalled();
    await page.show("/about", routes.get("/about")!);
    expect(scroll).toHaveBeenCalledWith(0, 0);
    scroll.mockRestore();
    page.close();
  });
});
