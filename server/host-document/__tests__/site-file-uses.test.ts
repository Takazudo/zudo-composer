import { describe, expect, it } from "vitest";
import { documentReferences } from "../site-file-uses";

const paths = (html: string, pathname = "/") => documentReferences(html, pathname).map(({ path }) => path);

describe("documentReferences", () => {
  it("collects same-site paths from attributes, srcset and CSS urls", () => {
    const html = `<img src="/images/a.png"><img srcset="./b.webp 1x, /images/c%20d.png 2x"><a href="docs/e.pdf?x=1#p">E</a>`
      + `<div style="background:url('/images/f.jpg')"></div><a href="https://example.com/g.png">G</a><img src="data:image/png;base64,AA"><a href="#top">T</a><a href="/x?a=1&amp;b=2">x</a>`;
    expect(paths(html, "/about/")).toEqual(["/about/b.webp", "/about/docs/e.pdf", "/images/a.png", "/images/c d.png", "/images/f.jpg", "/x"]);
  });

  it("says in which component's markup a file stands", () => {
    const html = `<html><head><link rel="icon" href="/icon.svg"><style>.hero { background: url(/hero.webp) }</style></head>`
      + `<body><main data-composer-target="page"><section data-composer-target="profile"><picture><source srcset="/portrait.webp"><img src="/portrait.jpg" alt="a > b"></picture><br></section>`
      + `<figure style="background: url(&quot;/wall.png&quot;)"></figure><img src="/portrait.jpg"></main><img src="/after.png"></body></html>`;
    expect(documentReferences(html, "/")).toEqual([
      { path: "/after.png", nodes: [] }, { path: "/hero.webp", nodes: [] }, { path: "/icon.svg", nodes: [] },
      { path: "/portrait.jpg", nodes: ["profile", "page"] }, { path: "/portrait.webp", nodes: ["profile"] }, { path: "/wall.png", nodes: ["page"] },
    ]);
  });

  it("reads neither comments nor scripts, and goes on behind them", () => {
    const html = `<!-- <img src="/draft.png"> --><script>const text = "<img src='/built.png'>"; if (1 < 2) run();</script><svg><image href=/chart.svg /><path d="M0 0"/></svg><img src=/shown.png>`;
    expect(paths(html)).toEqual(["/chart.svg", "/shown.png"]);
  });
});
