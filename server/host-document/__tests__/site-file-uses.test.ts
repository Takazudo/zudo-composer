import { describe, expect, it } from "vitest";
import { documentReferences } from "../site-file-uses";

describe("documentReferences", () => {
  it("collects same-site paths from attributes, srcset and CSS urls", () => {
    const html = `<img src="/images/a.png"><img srcset="./b.webp 1x, /images/c%20d.png 2x"><a href="docs/e.pdf?x=1#p">E</a>`
      + `<div style="background:url('/images/f.jpg')"></div><a href="https://example.com/g.png">G</a><img src="data:image/png;base64,AA"><a href="#top">T</a><a href="/x?a=1&amp;b=2">x</a>`;
    expect(documentReferences(html, "/about/")).toEqual(["/about/b.webp", "/about/docs/e.pdf", "/images/a.png", "/images/c d.png", "/images/f.jpg", "/x"]);
  });
});
