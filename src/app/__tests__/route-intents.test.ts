// @vitest-environment node
import { describe, expect, it } from "vitest";
import { decodeContentValuePath, encodeContentValuePath, formatIntent, parseIntent, type RouteIntent } from "../route-intents";

describe("strict workspace intents", () => {
  it("round-trips every provider-qualified target and declarative view", () => {
    const intents: RouteIntent[] = [
      { route: "composer", action: "new" },
      { route: "composer", providerId: "files", compositionId: "page" },
      { route: "content", providerId: "editorial", modelId: "people" },
      { route: "content", providerId: "catalog", modelId: "people", entryId: "person", viewId: "contact" },
      { route: "content", providerId: "catalog", modelId: "people", entryId: "person", fieldId: "gallery", valuePath: [2, "caption"] },
      { route: "mapping", providerId: "mapping-filesystem", mappingId: "card" },
      { route: "sitemapper", providerId: "sitemap-filesystem", sitemapId: "site", pageId: "home" },
      { route: "sitemapper", providerId: "sitemap-filesystem", sitemapId: "site", view: "map" },
      { route: "sitemapper", providerId: "sitemap-filesystem", sitemapId: "site", pageId: "article", visitorUrl: "/journal/first", view: "metadata" },
      { route: "sitemapper", providerId: "sitemap-filesystem", sitemapId: "site", pageId: "home", entry: { providerId: "content-filesystem", modelId: "faq", recordId: "first" }, fieldId: "question" },
      { route: "assets", providerId: "asset-files", assetId: "portrait" },
      { route: "assets", file: "assets/図版/10 form & light.png" },
    ];
    for (const intent of intents) expect(parseIntent(formatIntent(intent))).toEqual({ status: "matched", intent });
  });
  it("round-trips typed Content value pointers without confusing numeric field ids and list indexes", () => {
    expect(encodeContentValuePath(["123", 0, "caption"])).toBe("/f:123/i:0/f:caption");
    expect(decodeContentValuePath("/f:123/i:0/f:caption")).toEqual(["123", 0, "caption"]);
  });
  it("does not treat an isolated preview or bare module as a record", () => {
    for (const href of ["/", "/composer/preview?new=1", "/composer", "/content", "/assets", "/mapping", "/sitemapper"]) expect(parseIntent(href)).toEqual({ status: "none" });
  });
  it("rejects missing, duplicated, empty, malformed and unexpected parameters without fallback", () => {
    for (const href of [
      "/content?model=people", "/content?provider=one&provider=two&model=people", "/content?provider=one&model=people&model=other",
      "/content?provider=one&entry=person", "/content?provider=one&model=people&view=", "/content?provider=one&model=people&view=a&view=b",
      "/content?provider=one&model=People", "/content?provider=one&model=people&entry=../private", "/content?provider=../one&model=people",
      "/content?provider=one&model=people&tab=entries", "/composer?new=1&new=1", "/composer?new=0", "/composer?new=1&provider=files",
      "/content?provider=one&model=people&field=title", "/content?provider=one&model=people&entry=person&path=%2Ff%3Atitle",
      "/content?provider=one&model=people&entry=person&field=title&path=title", "/content?provider=one&model=people&entry=person&field=title&path=%2Fi%3A-1",
      "/content?provider=one&model=people&entry=person&field=title&path=%2Ff%3Atitle&path=%2Ff%3Aother",
      "/composer?provider=files", "/composer#/composition/files/page", "/mapping?provider=one&mapping=x&mapping=y", "/assets?provider=one&asset=",
      "/sitemapper?provider=one&page=home", "/sitemapper?provider=one&sitemap=site&view=tree", "/sitemapper?provider=one&sitemap=site&visitor=%2Fabout",
      "/sitemapper?provider=one&sitemap=site&page=home&visitor=%2F%2Fforeign.test", "/sitemapper?provider=one&sitemap=site&page=home&entry=first",
      "/sitemapper?provider=one&sitemap=site&page=home&field=question",
      "/assets?file=", "/assets?file=/etc/hosts", "/assets?file=a/../b.png", "/assets?file=a//b.png", "/assets?file=a%5Cb.png", "/assets?file=a%0Ab.png",
      "/assets?file=a.png&file=b.png", "/assets?file=a.png&provider=asset-files&asset=hero",
    ]) expect(parseIntent(href), href).toMatchObject({ status: "invalid" });
  });
  it("accepts locations and URLs, and refuses invalid typed builders at runtime", () => {
    const url = new URL("https://example.test/assets?provider=asset-files&asset=hero");
    expect(parseIntent(url)).toEqual(parseIntent({ pathname: url.pathname, search: url.search }));
    expect(() => formatIntent({ route: "content", providerId: "one", modelId: "../wrong" })).toThrow();
  });
});

it("qualifies native page links without introducing a visitor or preview route", () => {
  expect(parseIntent("/composer?native=1&sitemap=site&page=home")).toEqual({ status: "matched", intent: { route: "composer", mode: "page", sitemapId: "site", pageId: "home" } });
  expect(parseIntent("/composer?native=1&page=home").status).toBe("invalid");
  expect(parseIntent("/composer?native=1&provider=files&composition=home").status).toBe("invalid");
  expect(parseIntent("/composer?native=1&native=1").status).toBe("invalid");
  expect(formatIntent({ route: "composer", mode: "page", sitemapId: "site", pageId: "home" })).toBe("/composer?native=1&sitemap=site&page=home");
});

describe("native visitor URLs across reload", () => {
  it.each(["/lessons/", "/contact/?course=1#inquiry", "/contact/?course=stable-id&label=%E6%97%A5#form"])("round-trips the exact visitor URL %s", visitorUrl => {
    const intent = { route: "composer", mode: "page", sitemapId: "site", pageId: "home", visitorUrl } as const;
    const href = formatIntent(intent);
    expect(parseIntent(new URL(href, "https://editor.test"))).toEqual({ status: "matched", intent });
    const reloadUrl = new URL("/composer?native=1&sitemap=site&page=home", "https://editor.test");
    reloadUrl.searchParams.set("visitor", visitorUrl);
    expect(parseIntent(reloadUrl)).toEqual({ status: "matched", intent });
  });
  it.each(["", "//foreign.test/contact/", "https://foreign.test/contact/", "/\\foreign.test/contact/", "/contact/?x=%bad%", "/contact/?x=\nsecret"])("refuses malformed or foreign visitor URL %j", visitorUrl => {
    expect(parseIntent(`/composer?native=1&visitor=${encodeURIComponent(visitorUrl)}`).status).toBe("invalid");
    expect(() => formatIntent({ route: "composer", mode: "page", visitorUrl })).toThrow();
  });
  it("does not admit visitor state to the retired Assistant flag, ordinary compositions or duplicated query fields", () => {
    for (const query of ["assistant=1", "provider=files&composition=home", "new=1"]) expect(parseIntent(`/composer?${query}&visitor=%2Flessons%2F`).status).toBe("invalid");
    expect(parseIntent("/composer?native=1&visitor=%2Flessons&visitor=%2Fcontact").status).toBe("invalid");
  });
});
it("round trips native page Sitemap provider qualification without expanding other modes", () => {
  const intent = { route: "composer", mode: "page", sitemapProviderId: "sitemaps-filesystem", sitemapId: "main", pageId: "lessons", visitorUrl: "/lessons" } as const;
  expect(parseIntent(new URL(formatIntent(intent), "https://example.test"))).toEqual({ status: "matched", intent });
  for (const search of ["?native=1&sitemapProvider=files", "?assistant=1&sitemapProvider=files&sitemap=main&page=home", "?provider=files&composition=x&sitemapProvider=files"]) expect(parseIntent({ pathname: "/composer", search }).status).toBe("invalid");
});
