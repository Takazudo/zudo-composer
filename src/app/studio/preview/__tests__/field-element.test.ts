import { beforeEach, describe, expect, it } from "vitest";
import type { ContentValueSchema } from "../../../../content/model";
import { fieldElement, spellsText } from "../field-element";

const TEXT: ContentValueSchema = { kind: "text" };
let card: HTMLElement;
const found = (schema: ContentValueSchema, value: Parameters<typeof fieldElement>[2]) => fieldElement([card], schema, value)?.className ?? null;

beforeEach(() => {
  document.body.innerHTML = `
    <article class="card">
      <img class="cover" src="/uploaded-assets/asset-lamp.webp" alt="">
      <h3 class="name"><span class="words">Wick<br>Lamp</span></h3>
      <p class="price">$1,480.00</p>
      <time class="day" datetime="2026-03-04">March 4</time>
      <div class="body"><p class="first">A <strong class="bold">small</strong> lamp</p><ul class="list"><li class="one">Brass</li><li class="two">Glass</li></ul></div>
      <a class="more" href="/website-preview/products/lamp">More</a>
      <p class="stamp">2026-05-03 03:30</p>
      <span class="place">07</span> <span class="rank">No.12</span>
      <p class="since">Mar 5, 2026</p>
      <p class="short"><span class="cut">${"A lamp for late work. ".repeat(8).slice(0, 160)}…</span></p>
    </article>`;
  card = document.querySelector<HTMLElement>(".card")!;
});

describe("the element that shows a field", () => {
  it("is the smallest one with the whole text, however the page breaks its lines", () => {
    expect(found(TEXT, "Wick Lamp")).toBe("words");
    expect(found(TEXT, "Not on this page")).toBeNull();
    expect(found(TEXT, "")).toBeNull();
  });

  it("spans every line of a longer text", () => {
    expect(found({ kind: "markdown" }, "A **small** lamp\n\n- Brass\n- Glass")).toBe("body");
    expect(found({ kind: "markdown" }, "- Brass\n- Glass")).toBe("list");
  });

  it("reads numbers, dates, links and files as a page writes them", () => {
    expect(found({ kind: "number" }, 1480)).toBe("price");
    expect(found({ kind: "number" }, 148)).toBeNull();
    expect(found({ kind: "number" }, 480)).toBeNull();
    expect(found({ kind: "number" }, 7)).toBe("place");
    expect(found({ kind: "number" }, 12)).toBe("rank");
    expect(found({ kind: "number" }, 3)).toBeNull();
    expect(found({ kind: "number" }, 0)).toBeNull();
    expect(found({ kind: "date" }, "2026-03-04")).toBe("day");
    expect(found({ kind: "url" }, "/products/lamp")).toBe("more");
    expect(found({ kind: "asset-use", use: "image" }, { kind: "image", asset: { providerId: "files", assetId: "lamp" }, alt: "", decorative: true, caption: "" })).toBe("cover");
  });

  it("knows what a content rule makes of a date and of a long text", () => {
    const long = "A lamp for late work. ".repeat(9);
    expect(found({ kind: "date" }, "2026-03-05")).toBe("since");
    expect(found(TEXT, long)).toBe("cut");
    const [since, cut] = [".since", ".cut"].map((one) => card.querySelector(one)!);
    expect(spellsText(since!, { kind: "date" }, "2026-03-05")).toBe(true);
    expect(spellsText(since!, { kind: "date" }, "2026-03-04")).toBe(false);
    expect(spellsText(cut!, TEXT, long)).toBe(true);
    expect(spellsText(card, TEXT, long)).toBe(false);
  });

  it("holds a list and an object together by their parts", () => {
    expect(found({ kind: "list", item: TEXT }, ["Brass", "Glass"])).toBe("list");
    expect(found({ kind: "choice", options: [{ value: "b", label: "Brass" }] }, "b")).toBe("one");
  });
});
