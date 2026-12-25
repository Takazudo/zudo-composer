import { signal } from "@takazudo/zfb/zudo-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../../features/composer/component-provider";
import type { SiteHead } from "../../../../site-project/page-head";
import { brochurePack, brochureSite } from "../../../../test/brochure-site";
import { openStudio } from "../../../../test/open-studio";
import { cleanup, settle, waitFor } from "../../../../test/render";
import { HostPageFrame } from "../host-page-frame";
import type { HostPageSource } from "../host-pages";
import { createPagePatcher } from "../page-patch";
import type { PreviewPage } from "../preview-page";

// A real frame needs a browser; this one is a document to patch.
vi.mock("../page-frame", () => ({
  loadPageFrame: async (holder: HTMLElement, html: string, drawing: Document, pathname: string) => {
    const frame = document.createElement("iframe");
    frame.dataset.pathname = pathname;
    holder.append(frame);
    const page = frame.contentDocument!;
    page.documentElement.innerHTML = new DOMParser().parseFromString(html, "text/html").documentElement.innerHTML;
    frame.contentWindow!.scrollTo = vi.fn();
    return { frame, ...createPagePatcher(page, drawing) };
  },
}));

type Request = Parameters<HostPageSource["read"]>[0];

const saved = brochureSite();
const [provider] = saved.providers.content;
const copy = provider!.entries.find((entry) => entry.id === "home-copy")!;
const ref = { providerId: provider!.id, modelId: copy.modelId, recordId: copy.id };
const titleField = Object.keys(copy.values).find((id) => copy.values[id] === "Learn to draw")!;

/** Draws the title of the home copy it is given, else the saved one. */
const draw = ({ pathname, entries }: Request) => {
  const title = entries.find(({ record }) => record.id === copy.id)?.record.values[titleField] ?? copy.values[titleField];
  return `<!doctype html><title>${pathname}</title><h1>${String(title)}</h1><p>${pathname}</p>`;
};

async function open(answer: (request: Request, signal: AbortSignal) => Promise<string | null> = async (request) => draw(request), site?: SiteHead) {
  const read = vi.fn(answer);
  let notify = () => {};
  const source: HostPageSource = { read, subscribe: (listener) => { notify = listener; return () => {}; } };
  const shown = signal<PreviewPage | null>(null);
  const trouble = signal<string | null>(null);
  const opened = await openStudio(saved, {
    pack: createComposerComponentProvider(brochurePack), ...(site ? { site } : {}),
    children: (studio) => <HostPageFrame studio={studio} source={source} shown={shown} trouble={trouble} />,
  });
  const { drafts } = opened.studio.site;
  return {
    ...opened, read, shown, trouble,
    changed: () => notify(),
    type: (title: string) => drafts.edit(ref, copy.values, { ...copy.values, [titleField]: title }),
    heading: () => shown.value?.document.querySelector("h1")?.textContent,
    frames: () => opened.view.container.querySelectorAll("iframe").length,
  };
}

beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a page the site draws itself", () => {
  it("sends only what differs from the saved records, and keeps the document while someone types", async () => {
    const page = await open();
    await waitFor(() => expect(page.heading()).toBe("Learn to draw"));
    expect(page.read.mock.calls[0]![0]).toEqual({ pathname: "/", entries: [], without: [] });
    const { document } = page.shown.value!;
    page.type("Learn to paint");
    await waitFor(() => expect(page.heading()).toBe("Learn to paint"));
    expect(page.read.mock.lastCall![0].entries).toMatchObject([{ providerId: ref.providerId, record: { id: copy.id, values: { [titleField]: "Learn to paint" } } }]);
    expect(page.shown.value!.document).toBe(document);
    expect(page.shown.value!.index).toBe(page.studio.site.index.value);
  });

  it("gives the page the address visitors open it at, so its relative links lead to the same places", async () => {
    const page = await open(undefined, { name: "School", trailingSlash: true });
    const address = () => page.view.container.querySelector("iframe")?.dataset.pathname;
    await waitFor(() => expect(address()).toBe("/"));
    page.studio.openPage("/about");
    await waitFor(() => expect(address()).toBe("/about/"));
    expect(page.read.mock.lastCall![0].pathname).toBe("/about");
    expect(page.shown.value!.pathname).toBe("/about");
  });

  it("asks one question at a time, and then about the latest edit", async () => {
    const answers: (() => void)[] = [];
    const page = await open((request) => new Promise((resolve) => { answers.push(() => resolve(draw(request))); }));
    page.type("Learn to p");
    await page.studio.site.indexed();
    page.type("Learn to paint");
    await page.studio.site.indexed();
    await settle();
    expect(answers).toHaveLength(1);
    answers[0]!();
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(page.heading()).toBe("Learn to draw");
    answers[1]!();
    await waitFor(() => expect(page.heading()).toBe("Learn to paint"));
    expect(answers).toHaveLength(2);
  });

  it("drops the question about a page someone left", async () => {
    const page = await open((request, abort) => request.pathname === "/about"
      ? new Promise((_, reject) => { abort.addEventListener("abort", () => reject(new Error("aborted"))); })
      : Promise.resolve(draw(request)));
    await waitFor(() => expect(page.shown.value?.pathname).toBe("/"));
    page.studio.openPage("/about");
    await waitFor(() => expect(page.read.mock.lastCall![0].pathname).toBe("/about"));
    page.studio.openPage("/courses/figure-drawing");
    await waitFor(() => expect(page.shown.value?.pathname).toBe("/courses/figure-drawing"));
    expect(page.read.mock.calls.find(([request]) => request.pathname === "/about")![1].aborted).toBe(true);
    expect(page.trouble.value).toBeNull();
    expect(page.frames()).toBe(1);
  });

  it("says that a page takes a while instead of leaving the last one up", async () => {
    const page = await open((request) => request.pathname === "/about" ? new Promise(() => {}) : Promise.resolve(draw(request)));
    await waitFor(() => expect(page.shown.value?.pathname).toBe("/"));
    page.studio.openPage("/about");
    await waitFor(() => expect(page.shown.value).toBeNull(), { timeout: 2000 });
    page.studio.openPage("/");
    await waitFor(() => expect(page.shown.value?.pathname).toBe("/"));
    expect(page.read.mock.calls.filter(([request]) => request.pathname === "/")).toHaveLength(1);
  });

  it("keeps the last good page under the reason why the next one failed, and asks again once the site changed", async () => {
    let broken = false;
    const page = await open(async (request) => { if (broken) throw new Error("The site's source changed."); return draw(request); });
    await waitFor(() => expect(page.heading()).toBe("Learn to draw"));
    broken = true;
    page.type("Learn to paint");
    await waitFor(() => expect(page.trouble.value).toBe("The site's source changed."));
    expect(page.heading()).toBe("Learn to draw");
    const asked = page.read.mock.calls.length;
    await settle();
    expect(page.read.mock.calls).toHaveLength(asked);
    broken = false;
    page.changed();
    await waitFor(() => expect(page.heading()).toBe("Learn to paint"));
    expect(page.trouble.value).toBeNull();
  });

  it("asks again by itself once the browser is back online", async () => {
    let online = true;
    const page = await open(async (request) => { if (!online) throw new Error("The server does not answer."); return draw(request); });
    await waitFor(() => expect(page.heading()).toBe("Learn to draw"));
    online = false;
    page.type("Learn to paint");
    await waitFor(() => expect(page.trouble.value).toBe("The server does not answer."));
    online = true;
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(page.heading()).toBe("Learn to paint"));
    expect(page.trouble.value).toBeNull();
    const asked = page.read.mock.calls.length;
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(page.read).toHaveBeenCalledTimes(asked);
  });

  it("shows no page where the first answer failed", async () => {
    const page = await open(async () => null);
    await waitFor(() => expect(page.trouble.value).toBe("The site has no page at this address."));
    expect(page.shown.value).toBeNull();
    expect(page.read).toHaveBeenCalledTimes(1);
  });

  it("says so where the renderer cannot take unsaved edits", async () => {
    const page = await open(async (request) => {
      if (request.entries.length) throw Object.assign(new Error("saved only"), { code: "unsupported-capability" });
      return draw(request);
    });
    page.type("Learn to paint");
    await waitFor(() => expect(page.trouble.value).toBe("This preview shows saved entries only."));
    expect(page.heading()).toBe("Learn to draw");
  });

  it("turns between the versions of a page in place", async () => {
    const page = await open();
    page.type("Learn to paint");
    await waitFor(() => expect(page.heading()).toBe("Learn to paint"));
    const { document } = page.shown.value!;
    page.studio.version.value = "original";
    await waitFor(() => expect(page.shown.value?.version).toBe("original"));
    expect(page.heading()).toBe("Learn to draw");
    expect(page.shown.value!.document).toBe(document);
  });
});
