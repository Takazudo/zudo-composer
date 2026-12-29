import { beforeEach, describe, expect, it, vi } from "vitest";
import { activeComponentManifest, activeComponentProvider } from "../../../features/composer/active-pack";
import type { SiteProject } from "../../../site-project/model/types";
import { brochureSite } from "../../../test/brochure-site";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { asPublished, createSiteData, unfinishedEntries } from "../site-data";
import { entryKey } from "../entry-refs";

const ref = { providerId: "content-filesystem", modelId: "journal-articles", recordId: "article-small-loops" };
const presentation = { components: {}, entries: {}, pageMetadata: [], createLimits: {} };

let sample: SiteProject;
beforeEach(async () => {
  window.localStorage.clear();
  sample = (await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog)).project;
});

/** With `waiting`, every read takes the project as it is then and answers once its turn there is called. */
function setup(initial = sample, waiting?: (() => void)[], readPublishedContent: () => Promise<SiteProject["providers"]["content"]> = async () => sample.providers.content) {
  let project = initial;
  let notify: (channel?: string) => void = () => {};
  let look = () => {};
  const data = createSiteData({
    source: {
      async getCurrentSiteProject() {
        const read = structuredClone(project);
        if (waiting) await new Promise<void>((answer) => waiting.push(answer));
        return { status: "ready", project: read };
      },
      subscribeChanges: (listener) => { notify = listener; return () => {}; },
      readPublishedContent,
      watchPublishedContent: (listener) => { look = listener; return () => { look = () => {}; }; },
    },
    catalog: activeComponentProvider.catalog, manifest: activeComponentManifest, presentation, draftScope: (value) => value.id,
  });
  return { data, change(next: SiteProject) { project = next; notify("content"); }, look: () => look() };
}
const entries = (project: SiteProject) => project.providers.content[0]!.entries;
const heading = (project: SiteProject) => project.providers.content[0]!.models.find((model) => model.id === ref.modelId)!.document.fields.find((field) => field.key === "heading")!.id;
const saved = (project: SiteProject) => entries(project).find((entry) => entry.id === ref.recordId)!;

describe("site data", () => {
  it("shows unsaved edits everywhere at once without touching the saved project", async () => {
    const { data } = setup();
    data.start();
    await vi.waitFor(() => expect(data.phase.value).toBe("ready"));
    const field = heading(sample);
    data.drafts.edit(ref, saved(sample).values, { ...saved(sample).values, [field]: "Typed just now" });
    await vi.waitFor(() => expect(data.index.value!.entry(entryKey(ref))).toMatchObject({ title: "Typed just now", state: "draft" }));
    expect(saved(data.saved.value!).values[field]).not.toBe("Typed just now");
    expect(saved(data.working.value!).values[field]).toBe("Typed just now");
    data.dispose();
  });

  it("keeps showing a page while a required value of it is missing", async () => {
    const { data } = setup();
    data.start();
    await vi.waitFor(() => expect(data.phase.value).toBe("ready"));
    const values = { ...saved(sample).values };
    delete values[heading(sample)];
    data.drafts.edit(ref, saved(sample).values, values);
    await vi.waitFor(() => expect(data.index.value!.entry(entryKey(ref))!.state).toBe("attention"));
    expect(data.index.value!.page("/journal/review-in-small-loops")!.problem).toBeUndefined();
    expect(data.index.value!.route("/journal/review-in-small-loops")).toBeDefined();
    data.dispose();
  });

  it("answers the page while it reads a large site, and gives up a reading once a newer one starts", async () => {
    const { data } = setup();
    data.start();
    await vi.waitFor(() => expect(data.phase.value).toBe("ready"));
    const field = heading(sample);
    const type = (text: string) => data.drafts.edit(ref, saved(sample).values, { ...saved(sample).values, [field]: text });
    // Every look at the clock finds that a slice has passed, so each page waits for its own turn.
    let now = performance.now();
    let looks = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      looks += 1;
      if (looks === 12) queueMicrotask(() => { type("Half a title, then all of it"); void data.refresh(); });
      return (now += 50);
    });
    type("Half a tit");
    const shown: string[] = [];
    let done = false;
    void data.indexed().then(() => { done = true; });
    let turns = 0;
    while (!done) {
      await new Promise((resolve) => setTimeout(resolve));
      if (looks > 0) turns += 1;
      shown.push(data.index.value!.entry(entryKey(ref))!.title);
    }
    clock.mockRestore();
    expect(turns).toBeGreaterThan(10);
    expect(shown).not.toContain("Half a tit");
    expect(data.index.value!.entry(entryKey(ref))!.title).toBe("Half a title, then all of it");
    data.dispose();
  });

  it("takes another writer's change to other fields, and leaves a real clash to the save", async () => {
    const { data, change } = setup();
    data.start();
    await vi.waitFor(() => expect(data.phase.value).toBe("ready"));
    const field = heading(sample);
    const other = sample.providers.content[0]!.models.find((model) => model.id === ref.modelId)!.document.fields.find((candidate) => candidate.key === "intro")!.id;
    data.drafts.edit(ref, saved(sample).values, { ...saved(sample).values, [field]: "Mine" });
    const next = structuredClone(sample);
    saved(next).values[other] = "Changed elsewhere";
    change(next);
    await vi.waitFor(() => expect(data.drafts.get(entryKey(ref))!.values).toMatchObject({ [field]: "Mine", [other]: "Changed elsewhere" }));
    const clash = structuredClone(next);
    saved(clash).values[field] = "Theirs";
    change(clash);
    await vi.waitFor(() => expect(saved(data.saved.value!).values[field]).toBe("Theirs"));
    expect(data.drafts.get(entryKey(ref))).toMatchObject({ values: { [field]: "Mine" } });
    expect(data.drafts.get(entryKey(ref))!.base![field]).not.toBe("Theirs");
    data.dispose();
  });

  it("clears a draft once its values are saved, and keeps the last good pages when a read fails", async () => {
    const { data } = setup();
    data.start();
    await vi.waitFor(() => expect(data.phase.value).toBe("ready"));
    const field = heading(sample);
    data.drafts.edit(ref, saved(sample).values, { ...saved(sample).values, [field]: "Saved now" });
    data.applySaved(ref, { ...saved(sample), generation: 2, values: data.drafts.get(entryKey(ref))!.values });
    expect(data.drafts.drafts.value.size).toBe(0);
    expect(saved(data.saved.value!)).toMatchObject({ generation: 2 });
    await vi.waitFor(() => expect(data.index.value!.entry(entryKey(ref))!.title).toBe("Saved now"));
    data.dispose();
  });

  it.each(["before", "during"])("keeps the clear when a read started %s an unanswered save returns late", async (when) => {
    const reads: (() => void)[] = [];
    const { data } = setup(sample, reads);
    const initial = data.refresh();
    reads.shift()!();
    await initial;
    const values = { [heading(sample)]: "Pending" };
    const added = data.drafts.create(ref.providerId, ref.modelId, values), key = entryKey(added);
    entries(sample).push({ ...structuredClone(saved(sample)), id: added.recordId, values: {} });
    if (when === "during") data.drafts.sending(key, values);
    const late = data.refresh();
    if (when === "before") data.drafts.sending(key, values);
    data.drafts.edit(added, null, {});
    data.drafts.unconfirmed(key);
    reads.shift()!();
    await late;
    expect(data.drafts.get(key)).toMatchObject({ submitted: values, values: {} });
    data.dispose();
  });

  it("keeps what a save was answered with when a read that began before it comes in", async () => {
    const reads: (() => void)[] = [];
    const { data, change } = setup(sample, reads);
    data.start();
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    reads[0]!();
    await vi.waitFor(() => expect(data.phase.value).toBe("ready"));
    const field = heading(sample);
    const added = { ...ref, recordId: "article-new" }, removed = entries(sample).find((entry) => entry.modelId !== ref.modelId)!;
    const made = structuredClone(sample);
    entries(made).push({ ...structuredClone(saved(sample)), id: added.recordId, values: {} });
    change(made);
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    const values = { ...saved(sample).values, [field]: "Saved now" };
    data.applySaved(ref, { ...saved(sample), values });
    data.applySaved(added, { ...saved(sample), id: added.recordId, values });
    data.applySaved({ ...ref, modelId: removed.modelId, recordId: removed.id }, null);
    data.drafts.edit(ref, values, { ...values, [field]: "Typed after it" });
    const next = structuredClone(made);
    for (const entry of entries(next)) if (entry.id === ref.recordId || entry.id === added.recordId) Object.assign(entry, { values, generation: 9 });
    change(next);
    void data.refresh();
    reads[1]!();
    await vi.waitFor(() => expect(reads).toHaveLength(3));
    const held = () => new Map(entries(data.saved.value!).map((entry) => [entry.id, entry]));
    expect([ref, added].map(({ recordId }) => held().get(recordId)!.values[field])).toEqual(["Saved now", "Saved now"]);
    expect(held().has(removed.id)).toBe(false);
    expect(data.drafts.get(entryKey(ref))).toMatchObject({ base: values, values: { [field]: "Typed after it" } });
    reads[2]!();
    await vi.waitFor(() => expect(held().get(added.recordId)!.generation).toBe(9));
    expect(held().has(removed.id)).toBe(true);
    data.dispose();
  });

  it("compares with what was published last, whichever answer comes in first", async () => {
    const answers: ((content: SiteProject["providers"]["content"]) => void)[] = [];
    const { data } = setup(sample, undefined, () => new Promise((answer) => answers.push(answer)));
    data.start();
    answers[0]!([]);
    await vi.waitFor(() => expect(entries(data.published.value!)).toEqual([]));
    void data.refreshPublished();
    void data.refreshPublished();
    answers[2]!(sample.providers.content);
    await vi.waitFor(() => expect(entries(data.published.value!)).toHaveLength(entries(sample).length));
    answers[1]!([]);
    await new Promise((resolve) => setTimeout(resolve));
    expect(entries(data.published.value!)).toHaveLength(entries(sample).length);
    data.dispose();
  });

  it("follows a publish made elsewhere, and reads no page again while there was none", async () => {
    const changed = structuredClone(sample);
    saved(changed).values[heading(sample)] = "Saved before the publish";
    let live = sample.providers.content;
    const { data, look } = setup(changed, undefined, async () => live);
    data.start();
    const drafted = () => data.index.value?.entry(entryKey(ref))?.drafted;
    await vi.waitFor(() => { expect(data.original.value).not.toBeNull(); expect(drafted()).toBe(true); });
    const { value: before } = data.index;
    look();
    await data.indexed();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(data.index.value).toBe(before);
    live = changed.providers.content;
    look();
    await vi.waitFor(() => expect(drafted()).toBe(false));
    await vi.waitFor(() => expect(data.original.value!.entry(entryKey(ref))!.title).toBe("Saved before the publish"));
    data.dispose();
  });

  it("places a new Entry as if published and keeps one taken offline out", () => {
    const next = structuredClone(sample);
    saved(next).lifecycle = "draft";
    entries(next).push({ ...structuredClone(saved(next)), id: "article-new", generation: 0 });
    entries(next).push({ ...structuredClone(saved(next)), id: "article-empty", generation: 0, values: {} });
    const lifecycle = (project: SiteProject, id: string) => entries(project).find((entry) => entry.id === id)!.lifecycle;
    const shown = asPublished(next, sample);
    expect([lifecycle(shown, "article-new"), lifecycle(shown, "article-empty"), lifecycle(shown, ref.recordId)]).toEqual(["published", "published", "draft"]);
    expect(lifecycle(asPublished(next, null), "article-new")).toBe("draft");
    expect(lifecycle(asPublished(next, null, new Set([entryKey({ ...ref, recordId: "article-new" })])), "article-new")).toBe("published");
  });

  it("names an emptied text only where the Entry cannot be published without it", () => {
    const next = brochureSite();
    const model = next.providers.content[0]!.models.find((candidate) => candidate.id === "home-copy")!;
    const [title, closing] = ["title", "closing"].map((key) => model.document.fields.find((field) => field.key === key)!);
    title!.required = true;
    closing!.required = false;
    expect(asPublished(next, brochureSite()).providers.content).toEqual(next.providers.content);
    expect(asPublished(next, brochureSite()).providers.content[0]).toBe(next.providers.content[0]);
    const copy = entries(next).find((entry) => entry.id === "home-copy")!;
    copy.values = { [title!.id]: "", [closing!.id]: "" };
    expect(entries(asPublished(next, brochureSite())).find((entry) => entry.id === "home-copy")!.values).toEqual({ [title!.id]: "〈Title〉", [closing!.id]: "" });
  });

  it("names the field to fill in, also for a gap deeper inside it", () => {
    const next = brochureSite();
    const { fields } = next.providers.content[0]!.models.find(({ id }) => id === "home-copy")!.document as unknown as { fields: unknown[] };
    fields.push({ id: "home-address", key: "address", label: "Address", kind: "object", required: false, fields: [{ id: "address-city", key: "city", label: "City", kind: "text", required: true }] });
    const copy = entries(next).find(({ id }) => id === "home-copy")!;
    copy.values = { ...copy.values, "home-address": { "address-city": "" } };
    expect([...unfinishedEntries(next, brochureSite()).values()].map((gaps) => gaps.map(({ label }) => label))).toEqual([["Address"]]);
    copy.lifecycle = "draft";
    expect(unfinishedEntries(next, brochureSite()).size).toBe(0);
    expect(unfinishedEntries(next, { ...brochureSite(), providers: { ...brochureSite().providers, content: [] } }).size).toBe(1);
  });

  it("shows a new Entry's empty texts by their field names, on the page only", () => {
    const next = brochureSite();
    const course = next.providers.content[0]!.models.find((model) => model.id === "course")!;
    const field = (key: string) => course.document.fields.find((candidate) => candidate.key === key)!.id;
    const fresh = { ...structuredClone(entries(next).find((entry) => entry.id === "course-1")!), id: "course-4", generation: 0, lifecycle: "draft" as const, values: { [field("open")]: true, [field("order")]: 4, [field("name")]: " " } };
    entries(next).push(fresh);
    const shown = entries(asPublished(next, brochureSite())).find((entry) => entry.id === "course-4")!;
    expect(shown.values).toEqual({ [field("open")]: true, [field("order")]: 4, [field("name")]: "〈Name〉" });
    expect(fresh.values[field("name")]).toBe(" ");

    const rule = next.providers.mappings[0]!.records.find((record) => record.id === "open-courses")!.document;
    if (rule.mode.kind === "collection") rule.mode.query.conditions = [{ fieldId: field("name"), operator: "exists" }];
    expect(entries(asPublished(next, brochureSite())).find((entry) => entry.id === "course-4")!.values[field("name")]).toBe(" ");
  });
});
