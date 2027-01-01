import { signal } from "@takazudo/zfb/zudo-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeComponentManifest, activeComponentProvider } from "../../../features/composer/active-pack";
import { createDemoWorkspaceProviders } from "../../../hosted-demo/workspaces";
import type { SiteProject } from "../../../site-project/model/types";
import type { PageMetadataBinding } from "../../../site-project/page-head";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { defaultEditorLabels } from "../../editor-locale";
import { computeSiteProjectRevision } from "../../empty-site-project";
import { createProductionProviderIntegration, type ContentPublishing, type PublishedContent } from "../../provider-integration";
import { EditorialError } from "../../../content/editorial";
import { createEntryActions, type EntryLifecycle, type EntryStore } from "../entry-actions";
import { entryKey } from "../entry-refs";
import { createSiteData, type SiteData } from "../site-data";
import type { EntryFilter, PreviewVersion, StudioDialog } from "../studio-state";

const MODEL = "journal-articles";
const ref = { providerId: "content-filesystem", modelId: MODEL, recordId: "article-small-loops" };
const key = entryKey(ref);

let sample: SiteProject;
let site: SiteData;
beforeEach(async () => {
  window.localStorage.clear();
  sample = (await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog)).project;
});
afterEach(() => site.dispose());

/** The editor's state around a real Content store in memory, as a demo has it. */
async function open(publishedContent?: () => Promise<PublishedContent | null>, publishing?: ContentPublishing, pageMetadata: readonly PageMetadataBinding[] = []) {
  const integration = createProductionProviderIntegration({
    project: sample, sourceRevision: await computeSiteProjectRevision(sample), assetProvider: null,
    createProviders: createDemoWorkspaceProviders(), publishedContent,
  });
  expect(await integration.initialization.initialize()).toEqual({ status: "ready" });
  site = createSiteData({
    source: integration, catalog: activeComponentProvider.catalog, manifest: activeComponentManifest,
    presentation: { components: {}, entries: {}, pageMetadata, createLimits: {} }, draftScope: (project) => project.id,
  });
  site.start();
  const { store } = integration.contentProvider;
  const studio = {
    site, frame: { labels: defaultEditorLabels, notify: vi.fn() } as never, version: signal<PreviewVersion>("original"), inspect: signal(false), query: signal(""), status: signal<EntryFilter>("published"),
    dialog: signal<StudioDialog | null>(null), entryKey: signal<string | null>(key), closeEntry: vi.fn(), publishing,
  };
  const actions = createEntryActions(studio, () => store);
  await vi.waitFor(() => { expect(site.phase.value).toBe("ready"); expect(site.original.value).not.toBeNull(); });
  return { actions, studio, store, notify: (studio.frame as { notify: ReturnType<typeof vi.fn> }).notify };
}
const field = (name: string) => sample.providers.content[0]!.models.find((model) => model.id === MODEL)!.document.fields.find((candidate) => candidate.key === name)!.id;
const savedValues = () => sample.providers.content[0]!.entries.find((entry) => entry.id === ref.recordId)!.values;
const type = (id: string) => site.index.value!.type(id)!;
const entries = () => type(`content-filesystem/${MODEL}`).entries;
const revisions = async (store: Awaited<ReturnType<typeof open>>["store"]) => (await (store as unknown as { editorial: { listRevisions(input: unknown): Promise<{ revisions: readonly unknown[] }> } }).editorial.listRevisions({ entry: ref, limit: 50 })).revisions.length;
const edit = (values: Record<string, unknown>) => site.drafts.edit(ref, savedValues(), { ...savedValues(), ...values } as never);
const settled = (run: () => void) => vi.waitFor(run);

describe("entry actions", () => {
  it("saves everything typed as one revision, shows the draft and says so", async () => {
    const { actions, studio, store, notify } = await open(async () => sample.providers.content);
    const before = await revisions(store);
    edit({ [field("heading")]: "First" });
    edit({ [field("heading")]: "Second", [field("intro")]: "Also changed" });
    expect(await revisions(store)).toBe(before);
    expect(await actions.save(key)).toBe("saved");
    expect(await revisions(store)).toBe(Math.max(before, 1) + 1);
    expect(site.drafts.get(key)).toBeUndefined();
    await settled(() => expect(site.index.value!.entry(key)).toMatchObject({ title: "Second", drafted: true }));
    expect([studio.version.value, studio.inspect.value, studio.status.value]).toEqual(["draft", true, "all"]);
    expect(notify).toHaveBeenCalledWith("Draft saved · Local only");
    expect(actions.discardable(key)).toBe("revert");
  });

  it("keeps text typed while a save is running", async () => {
    const { actions } = await open(async () => sample.providers.content);
    edit({ [field("heading")]: "Sent" });
    const saving = actions.save(key);
    expect(actions.saving.value.get(key)).toEqual({ status: "saving" });
    edit({ [field("heading")]: "Typed later" });
    await saving;
    expect(site.drafts.get(key)!.values[field("heading")]).toBe("Typed later");
    expect(site.drafts.get(key)!.base![field("heading")]).toBe("Sent");
    expect(actions.saving.value.size).toBe(0);
  });

  it("keeps an edit back to the old text while a save is running", async () => {
    const { actions } = await open(async () => sample.providers.content);
    edit({ [field("heading")]: "Sent", [field("intro")]: "Sent too" });
    const saving = actions.save(key);
    edit({ [field("intro")]: "Sent too" });
    edit({});
    await saving;
    const { base, values } = site.drafts.get(key)!;
    expect([base![field("heading")], values[field("heading")]]).toEqual(["Sent", savedValues()[field("heading")]]);
    expect(values).toEqual(savedValues());
  });

  it("saves one field and leaves the rest of the typed text unsaved", async () => {
    const { actions, store } = await open(async () => sample.providers.content);
    edit({ [field("intro")]: "Still typing" });
    expect(await actions.saveField(key, field("heading"), "Set from elsewhere")).toBeNull();
    const loaded = await store.getEntry(ref.recordId);
    expect(loaded.status === "loaded" && loaded.record.values).toMatchObject({ [field("heading")]: "Set from elsewhere", [field("intro")]: savedValues()[field("intro")] });
    expect(site.drafts.get(key)!.values).toMatchObject({ [field("heading")]: "Set from elsewhere", [field("intro")]: "Still typing" });
    expect(site.drafts.get(key)!.base![field("heading")]).toBe("Set from elsewhere");
  });

  it("puts saved and unsaved edits back to what visitors see, in one revision", async () => {
    const { actions, studio, store } = await open(async () => sample.providers.content);
    edit({ [field("heading")]: "Saved draft" });
    await actions.save(key);
    edit({ [field("heading")]: "Saved draft", [field("intro")]: "Unsaved" });
    const before = await revisions(store);
    actions.askDiscard(key);
    const question = studio.dialog.value;
    expect(question).toMatchObject({ kind: "confirm", title: "Discard local draft?" });
    if (question?.kind !== "confirm") throw new Error("Expected a question.");
    expect(await question.run()).toBeNull();
    expect(await revisions(store)).toBe(before + 1);
    expect(site.drafts.get(key)).toBeUndefined();
    expect(studio.closeEntry).toHaveBeenCalled();
    await settled(() => expect(site.index.value!.entry(key)!.drafted).toBe(false));
    expect(actions.discardable(key)).toBeNull();
  });

  it("calls nothing local that a CMS shares with the team", async () => {
    const { actions, studio, notify } = await open(async () => sample.providers.content, { canPublish: true, plan: async () => ({ digest: "", entries: [], structureChanged: false }), apply: async () => undefined });
    edit({ [field("heading")]: "Shared draft" });
    await actions.save(key);
    expect(notify).toHaveBeenLastCalledWith("Draft saved");
    actions.askDiscard(key);
    expect(studio.dialog.value).toMatchObject({ title: "Discard draft?", action: "Discard draft" });
    actions.askUnpublish(key);
    expect(studio.dialog.value).toMatchObject({ message: expect.stringContaining("The next publish leaves it out.") });
  });

  it("puts back only the named fields when asked to", async () => {
    const { actions } = await open(async () => sample.providers.content);
    edit({ [field("heading")]: "Mine", [field("intro")]: "Mine too" });
    await actions.save(key);
    edit({ [field("heading")]: "Mine", [field("intro")]: "Mine too, later" });
    expect(await actions.revert(key, [field("heading")])).toBeNull();
    expect(site.drafts.get(key)!.values).toMatchObject({ [field("heading")]: savedValues()[field("heading")], [field("intro")]: "Mine too, later" });
  });

  it("knows only unsaved edits as drafts where the published site is unknown", async () => {
    const { actions } = await open();
    edit({ [field("heading")]: "Typed" });
    expect(actions.discardable(key)).toBe("revert");
    await settled(() => expect(site.index.value!.entry(key)).toMatchObject({ drafted: true, state: "draft" }));
    await actions.save(key);
    expect(actions.discardable(key)).toBeNull();
    await actions.unpublish(key);
    expect(actions.offline(key)).toBe(true);
    expect(await actions.republish(key)).toBeNull();
    expect(actions.offline(key)).toBe(false);
  });

  it("adds a new Entry with its first save and removes it again, through the trash", async () => {
    const { actions, notify, store } = await open(async () => sample.providers.content);
    const made = site.drafts.create(ref.providerId, MODEL, { ...savedValues(), [field("heading")]: "Brand new", [field("slug")]: "brand-new" });
    const fresh = entryKey(made);
    expect(actions.discardable(fresh)).toBe("remove");
    expect(await actions.save(fresh)).toBe("saved");
    expect(notify).toHaveBeenLastCalledWith(expect.stringMatching(/^Entry added · /));
    await settled(() => expect(entries()).toContain(fresh));
    expect(await actions.remove(fresh)).toBeNull();
    await settled(() => expect(entries()).not.toContain(fresh));
    expect((await store.getEntry(made.recordId)).status).toBe("not-found");
    const [trashed] = await actions.trashed(type(`content-filesystem/${MODEL}`));
    expect(trashed).toMatchObject({ recordId: made.recordId, values: { [field("heading")]: "Brand new" } });
    expect(await actions.restore(type(`content-filesystem/${MODEL}`), trashed!)).toBeNull();
    expect((await store.getEntry(made.recordId)).status).toBe("loaded");
  });

  it("takes an Entry offline before it can go to the trash", async () => {
    const { actions, store } = await open(async () => sample.providers.content);
    expect(await actions.trash(key)).toBe("Unpublish the entry before moving it to trash.");
    expect(await actions.unpublish(key)).toBeNull();
    expect(await store.getEntry(ref.recordId)).toMatchObject({ status: "loaded", record: { lifecycle: "draft" } });
    expect(await actions.trash(key)).toBeNull();
    expect((await store.getEntry(ref.recordId)).status).toBe("not-found");
  });

  it("catches up when someone else took the Entry away first", async () => {
    const { actions, store } = await open(async () => sample.providers.content);
    const now = async () => { const held = await store.getEntry(ref.recordId); return { entry: ref, expectedGeneration: held.status === "loaded" ? held.record.generation : 0 }; };
    const elsewhere = store as unknown as EntryLifecycle, refresh = vi.spyOn(site, "refresh");
    await elsewhere.unpublishSourceEntry(await now());
    expect(site.saved.value!.providers.content[0]!.entries.find(({ id }) => id === ref.recordId)!.lifecycle).toBe("published");
    expect(await actions.unpublish(key)).toBe("This entry is already unpublished.");
    await settled(() => expect(site.index.value!.entry(key)?.record.lifecycle).toBe("draft"));
    await elsewhere.trashSourceEntry(await now());
    expect(entries()).toContain(key);
    expect(await actions.trash(key)).toBe("This entry was already removed.");
    await settled(() => expect(entries()).not.toContain(key));
    const articles = type(`content-filesystem/${MODEL}`), [trashed] = await actions.trashed(articles);
    await elsewhere.restoreSourceEntry({ entry: ref, revisionId: trashed!.revisionId });
    expect(await actions.restore(articles, trashed!)).toBe("This entry was already restored.");
    await settled(() => expect(entries()).toContain(key));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("puts an Entry back on the site, before and after a release took it off", async () => {
    let published = sample.providers.content;
    const { actions, store, notify } = await open(async () => published);
    expect(actions.offline(key)).toBe(false);
    await actions.unpublish(key);
    expect(actions.offline(key)).toBe(true);
    expect(await actions.republish(key)).toBeNull();
    expect(notify).toHaveBeenLastCalledWith("Published again · Stays on the site");
    expect(await store.getEntry(ref.recordId)).toMatchObject({ status: "loaded", record: { lifecycle: "published" } });
    expect(actions.offline(key)).toBe(false);

    await actions.unpublish(key);
    published = structuredClone(published);
    published[0]!.entries.find(({ id }) => id === ref.recordId)!.lifecycle = "draft";
    await site.refreshPublished();
    await settled(() => expect(site.index.value!.entry(key)).toMatchObject({ offline: true, drafted: false }));
    expect(await actions.republish(key)).toBeNull();
    expect(notify).toHaveBeenLastCalledWith("Published again · Goes out with the next release");
    await settled(() => expect(site.index.value!.entry(key)).toMatchObject({ offline: false, drafted: true }));
    expect(actions.discardable(key)).toBeNull();
    expect(await actions.republish(key)).toBe("This entry is already published.");
    expect(notify).toHaveBeenLastCalledWith("This entry is already published.");
  });

  it("goes on where taking an Entry offline and away stopped halfway", async () => {
    const { actions, studio, store } = await open(async () => sample.providers.content);
    edit({ [field("intro")]: "Not saved" });
    actions.askTrash(key);
    const question = studio.dialog.value;
    if (question?.kind !== "confirm") throw new Error("Expected a question.");
    expect(question).toMatchObject({ title: "Unpublish this entry and move it to the trash?", message: expect.stringContaining("without the text you have not saved") });
    const trash = vi.fn(async () => { throw new Error("The disk is full."); });
    const lifecycle = store as unknown as Record<string, unknown>;
    const failing = new Proxy(lifecycle, { get: (target, name) => (name === "trashSourceEntry" ? trash : target[name as string]) }) as unknown as EntryStore;
    let now = failing;
    const halfway = createEntryActions(studio, () => now);
    halfway.askTrash(key);
    const again = studio.dialog.value;
    if (again?.kind !== "confirm") throw new Error("Expected a question.");
    expect(await again.run()).toBe("The disk is full.");
    expect(await store.getEntry(ref.recordId)).toMatchObject({ status: "loaded", record: { lifecycle: "draft" } });
    now = store as unknown as EntryStore;
    expect(await again.run()).toBeNull();
    expect((await store.getEntry(ref.recordId)).status).toBe("not-found");
    expect(site.drafts.get(key)).toBeUndefined();
  });

  it("says what keeps an Entry on the site before it asks to take it away", async () => {
    const provider = sample.providers.content[0]!;
    const copy = provider.models.find(({ id }) => id === "page-copy")!;
    (copy.document.fields as unknown[]).push({ id: "page-article", key: "article", label: "Article", required: false, kind: "reference", target: { providerId: provider.id, recordId: MODEL } });
    const names = (id: string) => { const entry = provider.entries.find((candidate) => candidate.id === id)!; entry.values = { ...entry.values, "page-article": ref }; };
    names("page-home");
    const { actions, studio } = await open(async () => sample.providers.content);
    actions.askTrash(key);
    const referrer = { ...ref, modelId: "page-copy", recordId: "page-home" };
    const title = `Page copy “${site.index.value!.entry(entryKey(referrer))!.title}”`;
    expect(studio.dialog.value).toEqual({ kind: "notice", title: "This entry has to stay", message: `${title} still refers to it. Take it out there first.` });
    const { values } = provider.entries.find(({ id }) => id === "page-home")!;
    site.drafts.edit(referrer, values, Object.fromEntries(Object.entries(values).filter(([id]) => id !== "page-article")));
    await vi.waitFor(() => {
      actions.askTrash(key);
      expect(studio.dialog.value).toMatchObject({ kind: "notice", message: `${title} still refers to it. Save the change you made there first.` });
    });
    site.drafts.discard(entryKey(referrer));
    actions.askUnpublish(entryKey({ ...ref, modelId: "home-content", recordId: "home-entry" }));
    expect(studio.dialog.value).toMatchObject({ kind: "notice", message: "The site's source code uses this entry: Home page mapping. Only a change to the source code can remove it." });
    actions.askUnpublish(entryKey({ ...ref, recordId: "article-moving-parts" }));
    expect(studio.dialog.value).toMatchObject({ kind: "confirm", title: "Unpublish this entry?" });
  });

  it("keeps the Entry a page's metadata comes from, unless the page is made from it", async () => {
    const source = { sitemapProviderId: "sitemap-filesystem", sitemapId: "sample-studio-sitemap", templateId: "page", providerId: "content-filesystem" };
    const { actions, studio } = await open(async () => sample.providers.content, undefined, [
      { ...source, pageId: "about-node", modelId: MODEL, recordId: "article-moving-parts", title: field("heading") },
      { ...source, pageId: "journal-entry-node", modelId: MODEL, title: field("heading") },
    ]);
    actions.askUnpublish(entryKey({ ...ref, recordId: "article-moving-parts" }));
    expect(studio.dialog.value).toEqual({ kind: "notice", title: "This entry has to stay", message: "The site's source code uses this entry: Page metadata · About. Only a change to the source code can remove it." });
    expect(site.index.value!.pages.find(({ entry }) => entry === key)?.texts?.recordId).toBe(ref.recordId);
    actions.askUnpublish(key);
    expect(studio.dialog.value).toMatchObject({ kind: "confirm", title: "Unpublish this entry?" });
  });

  it("leaves an Entry offline when its own text is put back, and publishes it again with a reset of everything", async () => {
    const { actions, studio, store } = await open(async () => sample.providers.content);
    edit({ [field("heading")]: "Changed" });
    await actions.save(key);
    expect(await actions.unpublish(key)).toBeNull();
    const asked = () => (studio.dialog.value?.kind === "confirm" ? studio.dialog.value.message : null);
    actions.askDiscard(key);
    expect(asked()).toMatch(/stays unpublished\.$/);
    actions.askResetAll();
    expect(asked()).toMatch(/One unpublished entry is published again\.$/);
    expect(await actions.resetAll()).toBeNull();
    const { lifecycle, values } = sample.providers.content[0]!.entries.find(({ id }) => id === ref.recordId)!;
    expect(await store.getEntry(ref.recordId)).toMatchObject({ status: "loaded", record: { lifecycle, values } });
  });

  it("brings Entries that visitors still see back from the trash with a reset, also when one names the other", async () => {
    const provider = sample.providers.content[0]!, other = { ...ref, recordId: "article-first-question" };
    (provider.models.find(({ id }) => id === MODEL)!.document.fields as unknown[]).push({ id: "article-next", key: "next", label: "Next", required: false, kind: "reference", target: { providerId: provider.id, recordId: MODEL } });
    const before = [other, ref].map(({ recordId }) => provider.entries.find(({ id }) => id === recordId)!);
    before[0]!.values["article-next"] = ref;
    const { actions, studio, store } = await open(async () => sample.providers.content);
    const held = () => Promise.all([other, ref].map(({ recordId }) => store.getEntry(recordId)));
    edit({ [field("heading")]: "Changed" });
    await actions.save(key);
    for (const each of [entryKey(other), key]) {
      expect(await actions.unpublish(each)).toBeNull();
      expect(await actions.trash(each)).toBeNull();
    }
    expect((await held()).map(({ status }) => status)).toEqual(["not-found", "not-found"]);
    await settled(() => expect(site.index.value!.removed).toHaveLength(2));
    actions.askResetAll();
    expect(studio.dialog.value).toMatchObject({ kind: "confirm", message: expect.stringMatching(/ 2 removed entries come back\.$/) });
    expect(await actions.resetAll()).toBeNull();
    expect(await held()).toMatchObject(before.map(({ values }) => ({ status: "loaded", record: { lifecycle: "published", values } })));
    await settled(() => { expect(site.index.value!.removed).toEqual([]); expect(type(`content-filesystem/${MODEL}`).drafts).toBe(0); });
  });

  it("takes an Entry that was offline off the site again, once the reset has removed what names it", async () => {
    const provider = sample.providers.content[0]!;
    (provider.models.find(({ id }) => id === "page-copy")!.document.fields as unknown[]).push({ id: "page-article", key: "article", label: "Article", required: false, kind: "reference", target: { providerId: provider.id, recordId: MODEL } });
    provider.entries.find(({ id }) => id === ref.recordId)!.lifecycle = "draft";
    const { actions, studio, store } = await open(async () => sample.providers.content);
    expect(actions.offline(key)).toBe(true);
    expect(await actions.republish(key)).toBeNull();
    const page = { ...ref, modelId: "page-copy", recordId: "page-home" };
    const { values } = provider.entries.find(({ id }) => id === "page-home")!;
    site.drafts.edit(page, values, { ...values, "page-article": ref });
    expect(await actions.save(entryKey(page))).toBe("saved");
    expect(await actions.unpublish(key)).toMatch(/used by/);
    actions.askResetAll();
    expect(studio.dialog.value).toMatchObject({ kind: "confirm", message: expect.stringMatching(/ One entry is taken offline again\.$/) });
    expect(await actions.resetAll()).toBeNull();
    expect(await store.getEntry(ref.recordId)).toMatchObject({ status: "loaded", record: { lifecycle: "draft" } });
    expect(await store.getEntry("page-home")).toMatchObject({ status: "loaded", record: { values } });
  });

  it("knows whether an assistant helps with a type, and asks the project once", async () => {
    const { studio } = await open();
    const other = { ...ref, modelId: "home-content", recordId: "home-entry" };
    const status = vi.fn(async () => ({ configured: true }));
    const scope = vi.fn(async (entry: typeof ref) => {
      if (entry.modelId !== MODEL) throw new EditorialError("forbidden", "Only articles.");
      return [{ id: "title" }];
    });
    const actions = createEntryActions(studio, () => ({ contentAi: { status, scope } }) as unknown as EntryStore);
    expect(await Promise.all([actions.assisted(ref), actions.assisted({ ...ref, recordId: "article-moving-parts" }), actions.assisted(other)])).toEqual([true, true, false]);
    expect(await actions.assisted(other)).toBe(false);
    expect(status).toHaveBeenCalledTimes(2);

    status.mockRejectedValueOnce(new Error("The connection was lost."));
    const later = createEntryActions(studio, () => ({ contentAi: { status, scope } }) as unknown as EntryStore);
    expect(await later.assisted(ref)).toBe(false);
    expect(await later.assisted(ref)).toBe(true);

    status.mockResolvedValue({ configured: false });
    expect(await createEntryActions(studio, () => ({ contentAi: { status, scope } }) as unknown as EntryStore).assisted(ref)).toBe(false);
    expect(await createEntryActions(studio, () => ({}) as EntryStore).assisted(ref)).toBe(false);
  });

  it("resets every draft at once", async () => {
    const { actions, store } = await open(async () => sample.providers.content);
    edit({ [field("heading")]: "Changed" });
    await actions.save(key);
    const kept = site.drafts.create(ref.providerId, MODEL, { [field("heading")]: "Saved new" });
    await actions.save(entryKey(kept));
    site.drafts.create(ref.providerId, MODEL, { [field("heading")]: "Never saved" });
    await settled(() => expect(entries()).toHaveLength(5));
    expect(await actions.resetAll()).toBeNull();
    expect(site.drafts.drafts.value.size).toBe(0);
    expect((await store.getEntry(kept.recordId)).status).toBe("not-found");
    await settled(() => { expect(entries()).toHaveLength(3); expect(site.index.value!.entry(key)!.drafted).toBe(false); });
  });
});
