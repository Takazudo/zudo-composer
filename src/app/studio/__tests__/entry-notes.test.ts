import { describe, expect, it } from "vitest";
import type { ContentFieldDefinition } from "../../../content/model";
import type { SiteProject } from "../../../site-project";
import { entryKey } from "../entry-refs";
import { affectedPlaces, metadataOnlyFields, placementNote, unshownNote, type EntryEdit } from "../entry-notes";
import type { EntryInfo, PageInfo, Placement, SiteIndex, TypeInfo } from "../site-index";

const field = (id: string, kind = "text") => ({ id, key: id, label: id[0]!.toUpperCase() + id.slice(1), required: false, kind }) as ContentFieldDefinition;
const place = (pathname: string, label: string, ...fields: string[]) => ({ pathname, label, fields, areas: [{ nodeId: label, fields: [] }] }) as unknown as Placement;
const page = (pathname: string, title: string, extra: Partial<PageInfo> = {}) => ({ pathname, address: pathname, title, ...extra }) as PageInfo;
const PAGES = [page("/", "Home"), page("/voices", "Voices")];
/** Where the texts of a page are kept. */
const ROW = { sitemapProviderId: "s", sitemapId: "main", pageId: "one", templateId: "t", providerId: "p", modelId: "m", recordId: "r", title: "title", description: "description" };

interface Row { values?: Record<string, unknown>; placements?: readonly Placement[]; lifecycle?: string }
type Lists = Record<string, readonly { conditions: readonly { fieldId: string; operator: string; value?: unknown }[]; limit: number }[]>;
function site(rows: Record<string, Row>, pages: readonly PageInfo[] = PAGES, lists: Lists = {}): SiteIndex {
  const entries = new Map(Object.entries(rows).map(([key, row]) => [key, { key, placements: row.placements ?? [], record: { values: row.values ?? {}, lifecycle: row.lifecycle ?? "published" } } as unknown as EntryInfo]));
  return { pages, page: (pathname: string) => pages.find((candidate) => candidate.pathname === pathname), entry: (key: string) => entries.get(key), lists: (pathname: string) => (lists[pathname] ?? []).map((query) => ({ query })) } as unknown as SiteIndex;
}
function edit(index: SiteIndex, extra: Partial<EntryEdit> & { orderField?: string; scopeField?: string; fields?: readonly ContentFieldDefinition[] } = {}): EntryEdit {
  const { orderField, scopeField, fields = [field("name"), field("order", "number"), field("group", "choice")], ...rest } = extra;
  const type = { orderField, scopeField, entries: ["a", "b"].filter((key) => index.entry(key)), model: { document: { fields } } } as unknown as TypeInfo;
  return { index, original: null, type, entry: index.entry("a")!, live: {}, changed: [], ...rest };
}

describe("what an edit does to the site", () => {
  it("affects the places that show the field, or all of them when position or group changes", () => {
    const type = { orderField: "order", scopeField: "group" }, places = [place("/", "Voices", "name"), place("/voices", "Voices", "name", "text")];
    expect(affectedPlaces(type, places, [])).toEqual(places);
    expect(affectedPlaces(type, places, ["text"])).toEqual([places[1]]);
    expect(affectedPlaces(type, places, ["order"])).toEqual(places);
  });

  it("says why an Entry shows nowhere", () => {
    const nowhere = site({ a: { lifecycle: "draft" } });
    expect(placementNote(edit(nowhere), false)).toBe("Unpublished. It leaves the site with the next release.");
    expect(placementNote(edit(nowhere), false, "publish")).toBe("Unpublished. It leaves the site with the next publish.");
    expect(placementNote({ ...edit(nowhere, { live: null }), entry: { ...nowhere.entry("a")!, offline: true } }, false)).toBe("Unpublished. Visitors do not see it.");
    expect(placementNote(edit(nowhere, { live: null }), true)).toBe("It shows on the site once its required fields are filled in.");
    expect(placementNote(edit(nowhere, { live: null }), false)).toBe("No placement yet. This draft needs a matching section in source code.");
  });

  it("warns about a shared position only within one group", () => {
    const shown = [place("/", "Voices", "name")];
    const at = (group: string) => site({ a: { placements: shown, values: { order: 2, group: "x" } }, b: { placements: shown, values: { order: 2, group } } });
    const options = { orderField: "order", scopeField: "group" };
    expect(placementNote(edit(at("x"), options), false)).toBe("Another entry has this display order. Entries with the same number are sorted by ID.");
    expect(placementNote(edit(at("y"), options), false)).toBeUndefined();
  });

  it("names the place an Entry leaves and the one it joins", () => {
    const before = site({ a: { placements: [place("/", "Beginners")] } });
    const moved = site({ a: { placements: [place("/voices", "Experts")] } });
    expect(placementNote(edit(moved, { original: before, changed: ["group"] }), false)).toBe("Moves from Home · Beginners to Voices · Experts.");
    const both = site({ a: { placements: [place("/", "Beginners"), place("/voices", "Experts")] } });
    expect(placementNote(edit(moved, { original: both, changed: ["group"] }), false)).toBe("No longer shows on Home · Beginners.");
    expect(placementNote(edit(both, { original: both, changed: ["name"] }), false)).toBeUndefined();
  });

  it("leaves to Metadata what nothing else reads, on a page that has it", () => {
    const metadata = { ...ROW, keywords: "tags", ogTitle: "shareTitle", ogImage: "cover" };
    const index = site({}, [page("/", "Home", { texts: metadata, metadata })]);
    const rule = (recordId: string, fields: readonly string[], conditions: readonly string[] = []) => ({ document: {
      contentModel: { providerId: "p", recordId }, bindings: [...fields.map((sourceFieldId) => ({ sourceFieldId })), { source: { kind: "entry-id" } }],
      mode: { kind: "collection", query: { conditions: conditions.map((fieldId) => ({ fieldId })), sort: [] } },
    } });
    const project = (...records: unknown[]) => ({ providers: { mappings: [{ records }] } }) as unknown as SiteProject;
    expect(metadataOnlyFields(project(), index, "p/m/r")).toEqual(["tags", "shareTitle", "cover"]);
    expect(metadataOnlyFields(project(rule("m", ["cover"], ["tags"]), rule("other", ["shareTitle"])), index, "p/m/r")).toEqual(["shareTitle"]);
    expect(metadataOnlyFields(project(), index, "p/m/other")).toEqual([]);
    expect(metadataOnlyFields(project(), site({}, [page("/404.html", "Not found", { texts: metadata })]), "p/m/r")).toEqual([]);
  });

  it("knows that a page without Metadata still shows the title of its own Entry", () => {
    const index = site({ a: {} }, [page("/404.html", "Not found", { texts: ROW })]);
    const nowhere = edit(index, { fields: [field("title"), field("note")], changed: ["title", "note"] });
    const own = { ...nowhere, entry: { ...nowhere.entry, key: entryKey(ROW) } };
    expect(placementNote(own, false)).toBeUndefined();
    expect(unshownNote(own)).toBe("No visual preview for Note.");
  });

  it("says that a page follows its slug", () => {
    const at = (pathname: string) => site({ a: { placements: [place(pathname, "Article")] } }, [page(pathname, "Article", { entry: "a" })]);
    expect(placementNote(edit(at("/notes/new"), { original: at("/notes/old"), changed: ["slug"], fields: [field("slug", "slug")] }), false)).toBe("Its page moves from /notes/old to /notes/new.");
  });

  it("says which lists a new Entry stays out of", () => {
    const index = site({ a: { placements: [place("/voices", "All voices")] }, b: { placements: [place("/voices", "All voices"), place("/", "Picks")] } });
    expect(placementNote(edit(index, { live: null }), false)).toBe("Home · Picks shows entries chosen in source code. New entries appear on Voices · All voices.");
  });

  it("says which field gets a new Entry into the lists it stays out of", () => {
    const pages = [...PAGES, page("/craft", "Craft"), page("/tools", "Tools")];
    const everywhere = [place("/voices", "All voices"), place("/", "Picks"), place("/craft", "Craft"), place("/tools", "Tools")];
    const rows = (values: Record<string, unknown>) => ({ a: { placements: [everywhere[0]!], values }, b: { placements: everywhere } });
    const asks = (fieldId: string, operator: string, value: unknown) => [{ conditions: [{ fieldId, operator, value }], limit: 4 }];
    const fields = [field("featured", "boolean"), field("tags", "list"), field("group", "choice")];
    const lists = { "/": asks("featured", "equals", true), "/craft": asks("tags", "contains", "craft"), "/tools": asks("tags", "contains", "tools") };
    const note = (values: Record<string, unknown>, extra: { scopeField?: string } = {}, of: Lists = lists) => placementNote(edit(site(rows(values), pages, of), { live: null, fields, ...extra }), false);
    expect(note({ featured: false })).toBe("Home · Picks, Craft and 1 more choose entries by Featured and Tags.");
    expect(note({ featured: false, tags: ["craft", "tools"] })).toBe("Home · Picks chooses entries by Featured.");
    expect(note({ featured: true, tags: ["craft", "tools"] })).toBe("Home · Picks, Craft and 1 more show only the first 4 entries.");
    const grouped = { "/": asks("group", "equals", "x"), "/craft": asks("group", "equals", "y") };
    expect(note({ group: "z" }, { scopeField: "group" }, grouped)).toBeUndefined();
  });

  it("names the edited fields no page shows, except position and group", () => {
    const index = site({ a: { placements: [place("/", "Voices", "name")] } });
    const options = { orderField: "order", scopeField: "group", fields: [field("name"), field("note"), field("order", "number"), field("group", "choice")] };
    expect(unshownNote(edit(index, { ...options, changed: ["name", "note", "order", "group"] }))).toBe("No visual preview for Note.");
    expect(unshownNote(edit(index, { ...options, changed: ["name"] }))).toBeUndefined();
  });
});
