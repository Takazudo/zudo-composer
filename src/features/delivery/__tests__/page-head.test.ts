import { beforeEach, describe, expect, it } from "vitest";
import { resolvePageHead } from "../../../site-project/page-head";
import { applyPageHead } from "../page-head";

const site = { name: "Sample", origin: "https://example.com" };
const fields = { suffix: " - Sample", title: "title", keywords: "words" };

describe("applyPageHead", () => {
  beforeEach(() => { document.head.innerHTML = '<link rel="stylesheet" href="/a.css">'; });

  it("replaces what the previous page put in the head and nothing else", () => {
    applyPageHead(document, resolvePageHead({ fields, values: { title: "One", words: "a" }, site, pathname: "/one" }).tags);
    applyPageHead(document, resolvePageHead({ fields, values: { title: "Two" }, site, pathname: "/two" }).tags);
    expect(document.title).toBe("Two - Sample");
    expect(document.head.querySelector('meta[name="keywords"]')).toBeNull();
    expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://example.com/two");
    expect(document.head.querySelector('link[rel="stylesheet"]')).not.toBeNull();
  });
});
