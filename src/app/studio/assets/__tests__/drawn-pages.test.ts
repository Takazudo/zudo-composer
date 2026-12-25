import { signal } from "@takazudo/zfb/zudo-react";
import { describe, expect, it, vi } from "vitest";
import type { SiteProject } from "../../../../site-project/model/types";
import type { SiteHead } from "../../../../site-project/page-head";
import { brochureIndex, brochureSite } from "../../../../test/brochure-site";
import type { HostPageSource } from "../../preview/host-pages";
import type { SiteIndex } from "../../site-index";
import { createDrawnPages } from "../drawn-pages";

type Asked = Parameters<HostPageSource["read"]>[0];

const page = (body: string) => `<html><head></head><body>${body}</body></html>`;
const refusal = (code: string) => Object.assign(new Error("Refused."), { code });
const renamed = (name: string): SiteProject => {
  const project = brochureSite();
  const entry = project.providers.content[0]!.entries.find(({ id }) => id === "course-1")!;
  Object.assign(entry, { values: { ...entry.values, name } });
  return project;
};

async function open(read: HostPageSource["read"], { saved = brochureSite(), shown = saved, head }: { saved?: SiteProject; shown?: SiteProject; head?: SiteHead } = {}) {
  const site = { index: signal<SiteIndex | null>(await brochureIndex(shown)), saved: signal<SiteProject | null>(saved), shown: signal<SiteProject | null>(shown) };
  return { site, look: createDrawnPages({ read }, site, head), all: site.index.value!.pages.map(({ pathname }) => pathname) };
}

describe("pages a hosted server draws one at a time", () => {
  it("reads what each of them refers to, a few at a time", async () => {
    let now = 0;
    let most = 0;
    const { look, all } = await open(async ({ pathname }) => {
      most = Math.max(most, now += 1);
      await Promise.resolve();
      now -= 1;
      return page(`<img src="/images${pathname}.png">`);
    });
    const drawn = await look(new AbortController().signal);
    expect(drawn!.complete).toBe(true);
    expect(drawn!.pages.map(({ pathname }) => pathname).sort()).toEqual([...all].sort());
    expect(drawn!.pages.find(({ pathname }) => pathname === "/about")!.references).toEqual([{ path: "/images/about.png", nodes: [] }]);
    expect(all.length).toBeGreaterThan(most);
    expect(most).toBe(3);
  });

  it("goes on where a read was broken off, and starts over once the site changed", async () => {
    const asked: string[] = [];
    let held: (() => void) | undefined;
    const { site, look, all } = await open(async ({ pathname }) => {
      asked.push(pathname);
      if (pathname === all.at(-1) && !held) await new Promise<void>((resolve) => { held = resolve; });
      return page("");
    });
    const abort = new AbortController();
    const broken = look(abort.signal);
    await vi.waitFor(() => { expect(held).toBeDefined(); expect(asked).toHaveLength(all.length); });
    abort.abort();
    held!();
    await expect(broken).rejects.toThrow();
    asked.length = 0;
    const { signal: open_ } = new AbortController();
    expect((await look(open_))!.complete).toBe(true);
    expect(asked).toEqual([all.at(-1)]);
    await look(open_);
    expect(asked).toHaveLength(1);
    site.shown.value = renamed("Life drawing");
    await look(open_);
    expect(asked).toHaveLength(1 + all.length);
  });

  it("is not complete while a page is refused, and asks for that page again", async () => {
    let broken = true;
    const read = vi.fn(async ({ pathname }: Asked) => { if (broken && pathname === "/about") throw refusal("render-failed"); return page(""); });
    const { look, all } = await open(read);
    const { signal: open_ } = new AbortController();
    expect(await look(open_)).toMatchObject({ complete: false, pages: { length: all.length - 1 } });
    broken = false;
    read.mockClear();
    expect(await look(open_)).toMatchObject({ complete: true, pages: { length: all.length } });
    expect(read.mock.calls.map(([{ pathname }]) => pathname)).toEqual(["/about"]);
  });

  it("shows the edits nobody saved, or only saved Entries where the site cannot do more", async () => {
    const shown = renamed("Life drawing");
    const overlay = vi.fn(async (asked: Asked) => { expect(asked.entries).toMatchObject([{ record: { id: "course-1", values: { name: "Life drawing" } } }]); return page(""); });
    const drawn = await open(overlay, { shown });
    expect((await drawn.look(new AbortController().signal))!.complete).toBe(true);
    expect(overlay).toHaveBeenCalledTimes(drawn.all.length);

    const savedOnly = vi.fn(async ({ entries }: Asked) => { if (entries.length) throw refusal("unsupported-capability"); return page(""); });
    const plain = await open(savedOnly, { shown });
    expect((await plain.look(new AbortController().signal))!.complete).toBe(true);
    expect(savedOnly.mock.calls.filter(([{ entries }]) => entries.length === 0)).toHaveLength(plain.all.length);
    expect(savedOnly.mock.calls.length).toBeLessThanOrEqual(plain.all.length + 3);
  });

  it("finds a file named from the page's own folder where visitors would load it", async () => {
    const { look } = await open(async ({ pathname }) => page(pathname === "/about" ? '<img src="team.jpg">' : ""), { head: { name: "Brochure", trailingSlash: true } });
    const drawn = await look(new AbortController().signal);
    expect(drawn!.pages.find(({ pathname }) => pathname === "/about")!.references).toEqual([{ path: "/about/team.jpg", nodes: [] }]);
  });
});
