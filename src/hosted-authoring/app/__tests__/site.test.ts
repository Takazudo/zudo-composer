// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hostedAssets } from "../assets";
import { hostedHostPages, hostedPublishedContent } from "../site";

const answering = (status: number, body: string): typeof fetch => async () => new Response(body, { status });
const draw = (fetchImpl: typeof fetch) => hostedHostPages("/api/authoring/", fetchImpl).read({ pathname: "/", entries: [], without: [] }, new AbortController().signal);

describe("the Assets library of a CMS", () => {
  const library = (fetchImpl: typeof fetch) => hostedAssets("/api/authoring", { files: [], truncated: false }, fetchImpl);

  it("is missing only where the server keeps no uploads", async () => {
    expect(await library(answering(404, ""))).toBeNull();
  });

  it("is there when the server cannot be asked, and then says so itself", async () => {
    for (const fetchImpl of [answering(503, ""), async () => { throw new TypeError("Failed to fetch"); }]) {
      const provider = await library(fetchImpl);
      expect(await provider!.initialization.initialize()).toMatchObject({ status: "error", error: { code: "unavailable" } });
    }
  });
});

describe("the site's pages in a CMS", () => {
  it("are what the server drew", async () => {
    const asked: string[] = [];
    const pages = hostedHostPages("/api/authoring/", async (input) => { asked.push(String(input)); return Response.json({ html: "<h1>Hi</h1>" }); });
    expect(await pages.read({ pathname: "/", entries: [], without: [] }, new AbortController().signal)).toBe("<h1>Hi</h1>");
    expect(asked).toEqual(["/api/authoring/pages"]);
  });

  it("say why they cannot be shown, in the server's words where it has some", async () => {
    await expect(draw(answering(422, JSON.stringify({ code: "page-refused", message: "This page needs a title." })))).rejects.toMatchObject({ code: "page-refused", message: "This page needs a title." });
    await expect(draw(answering(401, "<h1>Sign in</h1>"))).rejects.toThrow(/signed out/);
    await expect(draw(answering(200, "<h1>Sign in</h1>"))).rejects.toThrow(/could not be read/);
    await expect(draw(async () => { throw new TypeError("Failed to fetch"); })).rejects.toThrow(/does not answer/);
    await expect(hostedPublishedContent("/api/authoring", answering(502, ""))()).rejects.toThrow(/could not be read/);
  });
});
