import { describe, expect, it } from "vitest";
import type { SiteFile } from "../../../../assets";
import { assetDownloadMarkdown } from "../../../../assets/integration/download";
import { libraryKey, siteKey } from "../../../../features/assets/files";
import { createComposerComponentProvider } from "../../../../features/composer/component-provider";
import type { SiteProject } from "../../../../site-project/model/types";
import { brochureIndex, brochurePack, brochurePresentation } from "../../../../test/brochure-site";
import { createPlaceNames } from "../../place-names";
import { fileFinder, findFileUses, movePins, type FileUsesInput, type StoredFile } from "../file-uses";
import { brochureWithFiles, picture, PROVIDER, VERSION } from "./brochure-with-files";

const OLD = "b".repeat(64);
const site = (path: string): SiteFile => ({ path, url: `/${encodeURI(path)}`, mimeType: "image/jpeg", byteLength: 1, updatedAt: "2026-01-01T00:00:00.000Z" });
const stored: readonly StoredFile[] = ["mug", "pen", "ben"].map((id) => ({ id, versions: [VERSION, OLD].map((version) => ({ id: version, url: `/uploaded-assets/sha256-${id}-${version}.png` })) }));
const river = site("images/river.jpg"), team = site("images/our team (1).jpg");

describe("the files a value names", () => {
  const find = fileFinder(PROVIDER, stored, [river, team]);
  const mug = libraryKey("mug"), pen = libraryKey("pen");

  it("are found in every form Content can name one", () => {
    expect(find(picture("mug"))).toEqual([{ key: mug, versionId: VERSION }]);
    expect(find({ kind: "image", asset: { providerId: PROVIDER, assetId: "mug" } })).toEqual([{ key: mug }]);
    expect(find("![A mug](/uploaded-assets/asset-mug) and [the pen](/uploaded-assets/sha256-pen-" + OLD + '.png "Pen")')).toEqual([{ key: mug }, { key: pen, versionId: OLD, written: true }]);
    expect(find(`/uploaded-assets/asset-mug/sha256-${VERSION} 1x, /uploaded-assets/asset-pen 2x`)).toEqual([{ key: mug, versionId: VERSION, written: true }, { key: pen }]);
    expect(find(`Before\n\n${assetDownloadMarkdown({ kind: "download", asset: picture("pen").asset, label: "The pen", showType: false, showSize: false })}\n\nAfter`)).toEqual([{ key: pen, versionId: VERSION, written: true }]);
    expect(find([{ rows: [picture("mug"), "/images/our%20team%20%281%29.jpg?width=200"] }, null, 4])).toEqual([{ key: mug, versionId: VERSION }, { key: siteKey(team.path) }]);
  });
  it("count as chosen where a field both chooses a version and writes its address", () => {
    const address = `/uploaded-assets/asset-mug/sha256-${VERSION}`;
    for (const value of [[address, picture("mug")], [picture("mug"), address]]) expect(find(value)).toEqual([{ key: mug, versionId: VERSION }]);
  });
  it("are found by a whole address with characters that end one inside a text", () => {
    expect(find(`/${team.path}`)).toEqual([{ key: siteKey(team.path) }]);
    expect(find(`Look at /${team.path}`)).toEqual([]);
  });
  it("are not mistaken for others", () => {
    expect(find("/images/river.jpg.bak https://elsewhere.test/images/river.jpg images/river.jpg /uploaded-assets/asset-mugs")).toEqual([]);
    expect(find({ providerId: "other", assetId: "mug", versionId: VERSION })).toEqual([]);
  });
});

describe("moving pins to a new version", () => {
  const file = { providerId: PROVIDER, assetId: "mug" };
  const next = "c".repeat(64);

  it("changes the pins on the replaced version alone", () => {
    const value = { list: [picture("mug"), picture("mug", OLD), picture("pen")], note: "mug" };
    expect(movePins(value, file, VERSION, next)).toEqual({ list: [picture("mug", next), picture("mug", OLD), picture("pen")], note: "mug" });
    expect(value.list[0]).toEqual(picture("mug"));
  });
  it("gives back the very same value when there is none", () => {
    const value = { list: [picture("mug", OLD), picture("pen")], text: "/uploaded-assets/asset-mug" };
    expect(movePins(value, file, VERSION, next)).toBe(value);
  });
});

describe("the places that show a file", () => {
  const names = createPlaceNames(createComposerComponentProvider(brochurePack).manifest, brochurePresentation);
  const uses = async (project: SiteProject, input: Partial<FileUsesInput> = {}, options: Parameters<typeof brochureIndex>[1] = {}) =>
    findFileUses({ index: await brochureIndex(project, options), names, providerId: PROVIDER, stored, site: [river, team], ...input });
  const rows = (found: ReadonlyMap<string, readonly { title: string; detail: string }[]>, key: string) => found.get(key)?.map(({ title, detail }) => `${title}: ${detail}`);
  const change = (edit: (values: { home: Record<string, unknown>; course: Record<string, unknown> }, project: SiteProject) => void) => {
    const project = brochureWithFiles();
    const { entries } = project.providers.content[0]!;
    const values = (id: string) => entries.find((entry) => entry.id === id)!.values as Record<string, unknown>;
    edit({ home: values("home-copy"), course: values("course-1") }, project);
    return project;
  };
  /** Writes the text of the About page, which stands in source code. */
  const writeAbout = ({ providers }: SiteProject, text: string) => {
    const visit = (nodes: readonly { id: string; props: Record<string, unknown>; slots: Record<string, readonly never[]> }[]): void => nodes.forEach((node) => { if (node.id === "about-copy") node.props.text = text; Object.values(node.slots).forEach(visit); });
    visit(providers.compositions[0]!.records.find(({ id }) => id === "about-page")!.document.root as never);
  };

  it("are the Entries themselves while no page shows the field", async () => {
    const found = await uses(brochureWithFiles());
    expect(rows(found, libraryKey("mug"))).toEqual(["Figure drawing: Cover · Course"]);
    expect(rows(found, libraryKey("ben"))).toEqual(["Figure drawing: Teachers · Course"]);
    expect(found.get(libraryKey("mug"))![0]).toMatchObject({ versionId: VERSION, target: { kind: "entry", fieldId: "cover" } });
    expect(found.get(siteKey("images/river.jpg"))).toBeUndefined();
  });

  it("are the pages in their order, each with the field that brings the file there", async () => {
    const project = change(({ home, course }) => { home["home-copy-closing"] = "By the ![river](/images/river.jpg)"; course["course-name"] = "Drawing /images/river.jpg"; });
    const found = await uses(project);
    expect(rows(found, siteKey("images/river.jpg"))).toEqual(["Home: Closing line · /", "Home: Name · /", `${"Drawing /images/river.jpg"}: Name · /courses/figure-drawing`]);
    expect(found.get(siteKey("images/river.jpg"))!.map(({ target }) => target)).toEqual([
      expect.objectContaining({ kind: "entry", fieldId: "home-copy-closing", place: expect.objectContaining({ pathname: "/" }) }),
      expect.objectContaining({ kind: "entry", fieldId: "course-name", place: expect.objectContaining({ pathname: "/" }) }),
      expect.objectContaining({ kind: "entry", fieldId: "course-name", place: expect.objectContaining({ pathname: "/courses/figure-drawing" }) }),
    ]);
  });

  it("include the image a page is shared with", async () => {
    const row = { sitemapProviderId: "sitemap-filesystem", sitemapId: "main", templateId: "site-frame", pageId: "about", providerId: "content-filesystem", modelId: "course", recordId: "course-1", title: "course-name", ogImage: "cover" };
    const found = await uses(brochureWithFiles(), {}, { pageMetadata: [row] });
    expect(rows(found, libraryKey("mug"))).toEqual(["About: Social image · /about"]);
    expect(found.get(libraryKey("mug"))![0]!.target).toEqual({ kind: "metadata", pathname: "/about" });
  });

  it("include what only source code names, but not a component that shows a listed field", async () => {
    const project = change(({ home }, site) => { home["home-copy-closing"] = "/images/river.jpg"; writeAbout(site, "/images/river.jpg"); });
    const drawn = [
      { pathname: "/", references: [{ path: "/images/river.jpg", nodes: ["host-local-home-closing"] }, { path: `/${team.path}`, nodes: [] }] },
      { pathname: "/about", references: [{ path: `/${team.path}`, nodes: ["host-local-about-place"] }, { path: "/images/gone.jpg", nodes: [] }] },
    ];
    const found = await uses(project, { drawn });
    expect(rows(found, siteKey("images/river.jpg"))).toEqual(["Home: Closing line · /", "About: Copy · /about"]);
    expect(rows(found, siteKey(team.path))).toEqual(["Home: /", "About: Copy · /about"]);
    expect(found.get(siteKey(team.path))!.map(({ target }) => target)).toEqual([{ kind: "component", pathname: "/" }, { kind: "component", pathname: "/about", nodeId: "host-local-about-place" }]);
  });

  it("keep their version where it stands in a text or in source code", async () => {
    const address = `/uploaded-assets/asset-mug/sha256-${VERSION}`;
    const project = change(({ home }, site) => { home["home-copy-closing"] = `By the ![mug](${address})`; writeAbout(site, `![mug](${address})`); });
    const found = (await uses(project)).get(libraryKey("mug"))!;
    expect(found.map(({ detail, versionId, fixed }) => [detail, versionId, fixed])).toEqual([["Closing line · /", VERSION, true], ["Copy · /about", VERSION, true], ["Cover · Course", VERSION, undefined]]);
  });

  it("tell two versions of a file apart", async () => {
    const found = await uses(change(({ course }) => { course.gallery = [picture("mug", OLD), picture("mug"), picture("mug")]; }));
    expect(found.get(libraryKey("mug"))!.map(({ detail, versionId }) => [detail, versionId])).toEqual([["Cover · Course", VERSION], ["Gallery · Course", OLD], ["Gallery · Course", VERSION]]);
  });
});
