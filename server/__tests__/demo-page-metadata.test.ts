import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_ROOT } from "../../plugins/roots.mjs";
import { compiledPageHeads, pageMetadataProblems, type HeadTag } from "../../src/site-project/page-head";
import { loadHostContext } from "../host-context.mjs";
import { compileStaticSite } from "../site-build/compile";

const content = (tags: readonly HeadTag[], key: string) => tags.flatMap((tag) => (tag.tag === "meta" && tag.key === key ? [tag.content] : []))[0];

describe.each(["demo-blog", "demo-landing", "demo-sample", "demo-webshop"])("%s", (name) => {
  it("describes every page for search results and shared links", async () => {
    const host = join(APP_ROOT, "packages", name);
    const { composerConfig: { hostDocument, paths }, pack } = await loadHostContext({ workspaceRoot: host, env: {} });
    const { site, pageMetadata } = hostDocument!;
    const { project, build, assetPins } = await compileStaticSite({ projectPath: join(host, "site-project.json"), pack, assetsStoreRoot: paths.assets });

    expect(pageMetadataProblems(project, pageMetadata)).toEqual([]);
    const heads = compiledPageHeads(project, build.routes, { site, pageMetadata }, assetPins);
    expect(Object.keys(heads).sort()).toEqual(build.routes.map(({ pathname }) => pathname).sort());

    const titles = Object.values(heads).map(([title]) => title?.tag === "title" ? title.text : "");
    expect(titles).not.toContain("");
    expect(new Set(titles).size).toBe(titles.length);
    for (const [pathname, tags] of Object.entries(heads)) {
      expect(content(tags, "description")?.length, pathname).toBeGreaterThan(20);
      expect(content(tags, "og:image"), pathname).toMatch(new RegExp(`^${site!.origin}/uploaded-assets/sha256-[a-f0-9]{64}\\.webp$`, "u"));
    }
    // The image shared links fall back to is published only while a page shows it.
    expect(assetPins.map(({ url }) => url)).toContain(site!.image);
  });
});
