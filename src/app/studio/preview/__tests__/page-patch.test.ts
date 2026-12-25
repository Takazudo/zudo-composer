import { describe, expect, it, vi } from "vitest";
import { createPagePatcher } from "../page-patch";

const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
const body = (markup: string, head = "") => `<!doctype html><html><head><title>Page</title>${head}</head><body>${markup}</body></html>`;

/** A page loaded from one drawing, and what brings it to the next. `early` is what an inline script does while it loads. */
function loaded(markup: string, head?: string, early?: (page: Document) => void) {
  const live = parse(body(markup, head));
  early?.(live);
  const patcher = createPagePatcher(live, parse(body(markup, head)));
  return {
    live,
    find: <E extends Element = HTMLElement>(selector: string) => live.querySelector<E>(selector)!,
    draw: (next: string, nextHead = head) => patcher.patch(parse(body(next, nextHead))),
  };
}

describe("patching a page on screen", () => {
  it("changes text in place, so listeners and what a script added stay", () => {
    const page = loaded(`<main><h1 class="title">Old</h1><p>Same</p></main>`);
    const heading = page.find("h1");
    const pressed = vi.fn();
    heading.addEventListener("click", pressed);
    heading.classList.add("is-visible");
    page.find("main").insertAdjacentHTML("afterbegin", `<aside>Added by a script</aside>`);
    expect(page.draw(`<main><h1 class="title big">New</h1><p>Same</p></main>`)).toBe(true);
    expect(page.find("h1")).toBe(heading);
    expect(heading.className).toBe("title is-visible big");
    page.find("h1").click();
    expect(pressed).toHaveBeenCalled();
    expect(page.live.body.textContent).toBe("Added by a scriptNewSame");
  });

  it("keeps each card while cards are added, removed and put in another order", () => {
    const card = (id: string, text = id) => `<li data-composer-target="${id}">${text}</li>`;
    const page = loaded(`<ul>${card("a")}${card("b")}${card("c")}</ul>`);
    const [a, , c] = page.live.querySelectorAll("li");
    expect(page.draw(`<ul>${card("c")}${card("new")}${card("a", "A!")}</ul>`)).toBe(true);
    const after = [...page.live.querySelectorAll("li")];
    expect(after.map((item) => item.textContent)).toEqual(["c", "new", "A!"]);
    expect([after[0], after[2]]).toEqual([c, a]);
    page.draw(`<ul></ul>`);
    page.draw(`<ul>${card("b")}</ul>`);
    expect(page.find("ul").innerHTML).toBe(card("b"));
  });

  it("tells the roots of one component apart", () => {
    const page = loaded(`<h2 data-composer-target="x">One</h2><p data-composer-target="x">Two</p><p data-composer-target="x">Three</p>`);
    const roots = [...page.live.body.children];
    page.draw(`<h2 data-composer-target="x">One</h2><p data-composer-target="x">Zwei</p><p data-composer-target="x">Drei</p>`);
    expect([...page.live.body.children]).toEqual(roots);
    expect(page.live.body.textContent).toBe("OneZweiDrei");
  });

  it("merges attributes and styles with what a script set", () => {
    const page = loaded(`<a href="/a" title="Go" style="color: red; top: 1px">x</a><svg><use xlink:href="#a"></use></svg>`);
    const link = page.find("a");
    link.style.setProperty("--shift", "12px");
    link.setAttribute("data-seen", "");
    page.draw(`<a href="/b" style="color: blue">x</a><svg><use xlink:href="#b"></use></svg>`);
    expect(link.getAttribute("href")).toBe("/b");
    expect(link.hasAttribute("title")).toBe(false);
    expect(link.hasAttribute("data-seen")).toBe(true);
    expect([link.style.color, link.style.top, link.style.getPropertyValue("--shift")]).toEqual(["blue", "", "12px"]);
    expect(page.find("use").getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe("#b");
  });

  it("brings the head along and leaves the editor's own sheet alone", () => {
    const page = loaded("<p>Same</p>", `<meta name="description" content="Old"><meta property="og:title" content="Old">`);
    const sheet = page.live.createElement("style");
    page.live.head.append(sheet);
    page.draw("<p>Same</p>", `<meta name="keywords" content="a, b"><meta name="description" content="New"><meta property="og:title" content="Old">`);
    expect([...page.live.querySelectorAll("meta")].map((meta) => meta.content)).toEqual(["a, b", "New", "Old"]);
    expect(sheet.isConnected).toBe(true);
  });

  it("never writes into an element of the same kind that a script added", () => {
    const page = loaded(`<main><p>Old</p><p>Two</p></main>`);
    page.find("main").insertAdjacentHTML("afterbegin", "<p>Added</p>");
    expect(page.draw(`<main><p>New</p><p>Two</p></main>`)).toBe(true);
    expect(page.find("main").innerHTML).toBe("<p>Added</p><p>New</p><p>Two</p>");
    page.find("main").insertAdjacentHTML("afterbegin", "<p>Later</p>");
    expect(page.draw(`<main><p>Newer</p><p>Three</p><p>Four</p></main>`)).toBe(true);
    expect(page.find("main").innerHTML).toBe("<p>Later</p><p>Added</p><p>Newer</p><p>Three</p><p>Four</p>");

    const early = loaded(`<main><p>Old</p></main>`, "", (live) => live.querySelector("main")!.insertAdjacentHTML("afterbegin", "<p>Added</p>"));
    early.draw(`<main><p>New</p></main>`);
    expect(early.find("main").innerHTML).toBe("<p>Added</p><p>New</p>");
  });

  it("follows an element that a script moved, and leaves one away that it removed", () => {
    const page = loaded(`<main><h1>Old</h1><dialog><b>Old</b></dialog><i>Loading</i></main>`);
    page.live.body.append(page.find("dialog"));
    page.find("i").remove();
    expect(page.draw(`<main><h1>New</h1><dialog><b>New</b></dialog><i>Loading</i></main>`)).toBe(true);
    expect(page.live.body.innerHTML).toBe("<main><h1>New</h1></main><dialog><b>New</b></dialog>");
    expect(page.draw(`<main><h1>New</h1><i>Loading</i></main>`)).toBe(true);
    expect(page.live.body.innerHTML).toBe("<main><h1>New</h1></main>");
  });

  it("asks for a fresh load where a script took away what differs", () => {
    const page = loaded(`<h1>Old</h1><div><p>One</p><p>Two</p></div>`);
    page.find("div").replaceChildren();
    expect(page.draw(`<h1>New</h1><div><p>One</p><p>Two</p></div>`)).toBe(true);
    expect(page.draw(`<h1>Newer</h1><div><p>One</p><p>Three</p></div>`)).toBe(false);
    expect(page.live.body.innerHTML).toBe("<h1>New</h1><div></div>");
  });

  it("asks for a fresh load where a script or an island differs, and touches nothing then", () => {
    const script = loaded(`<p>Old</p><script>start(1)</script>`);
    expect(script.draw(`<p>New</p><script>start(2)</script>`)).toBe(false);
    expect(script.find("p").textContent).toBe("Old");
    const island = loaded(`<p>Old</p><div data-zfb-island="Menu"><b>1</b></div>`);
    expect(island.draw(`<p>New</p><div data-zfb-island="Menu"><b>2</b></div>`)).toBe(false);
    expect(island.draw(`<p>New</p><div data-zfb-island="Menu"><b>1</b></div>`)).toBe(true);
    const template = loaded(`<p>Old</p><template><b>1</b></template>`);
    expect(template.draw(`<p>New</p><template><b>2</b></template>`)).toBe(false);
    const data = loaded(`<script type="application/ld+json">{"name":"Old"}</script>`);
    expect(data.draw(`<script type="application/ld+json">{"name":"New"}</script>`)).toBe(true);
    expect(data.find("script").textContent).toBe(`{"name":"New"}`);
  });

  it("changes nothing for the same drawing", async () => {
    const page = loaded(`<main><p>Same</p></main>`);
    const seen = vi.fn();
    new MutationObserver(seen).observe(page.live, { subtree: true, childList: true, attributes: true, characterData: true });
    expect(page.draw(`<main><p>Same</p></main>`)).toBe(true);
    await Promise.resolve();
    expect(seen).not.toHaveBeenCalled();
  });
});
