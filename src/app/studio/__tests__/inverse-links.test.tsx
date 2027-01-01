import { signal } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { activeComponentProvider } from "../../../features/composer/active-pack";
import { createDemoWorkspaceProviders } from "../../../hosted-demo/workspaces";
import { cleanup, fireEvent, render, settle } from "../../../test/render";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { defaultEditorLabels } from "../../editor-locale";
import { computeSiteProjectRevision } from "../../empty-site-project";
import { createProductionProviderIntegration } from "../../provider-integration";
import { createEntryActions, type EntryStore } from "../entry-actions";
import { entryKey } from "../entry-refs";
import { InverseLinks } from "../inverse-links";
import { createSiteData, type SiteData } from "../site-data";
import type { StudioState } from "../studio-state";

const PROVIDER = "content-filesystem";
const article = (recordId: string) => ({ providerId: PROVIDER, modelId: "journal-articles", recordId });
const page = (recordId: string) => ({ providerId: PROVIDER, modelId: "page-copy", recordId });
const loops = article("article-small-loops");
const question = article("article-first-question");
const inverse = { id: "recommended", label: "Recommended on", source: { providerId: PROVIDER, recordId: "page-copy" }, fieldId: "page-articles" };

let site: SiteData | undefined;
afterEach(() => { cleanup(); site?.dispose(); site = undefined; window.localStorage.clear(); });

/** Pages that name the articles they recommend. `refuse` stands for Entries the store will not take. */
async function open(kind: "reference" | "reference-list", links: Record<string, unknown>, refuse: (recordId: string) => boolean = () => false) {
  const { project } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
  const provider = project.providers.content[0]!;
  const model = provider.models.find((candidate) => candidate.id === "page-copy")!;
  (model.document.fields as unknown[]).push({ id: inverse.fieldId, key: "articles", label: "Recommended articles", required: false, kind, target: { providerId: PROVIDER, recordId: loops.modelId }, ...(kind === "reference-list" && { ordered: true }) });
  for (const entry of provider.entries) if (links[entry.id]) entry.values = { ...entry.values, [inverse.fieldId]: links[entry.id] as never };
  const integration = createProductionProviderIntegration({ project, sourceRevision: await computeSiteProjectRevision(project), assetProvider: null, createProviders: createDemoWorkspaceProviders(), publishedContent: async () => project.providers.content });
  expect(await integration.initialization.initialize()).toEqual({ status: "ready" });
  const { catalog, manifest } = activeComponentProvider;
  site = createSiteData({ source: integration, catalog, manifest, presentation: { components: {}, entries: {}, pageMetadata: [], createLimits: {} }, draftScope: ({ id }) => id });
  site.start();
  await vi.waitFor(() => { expect(site!.phase.value).toBe("ready"); expect(site!.original.value).not.toBeNull(); });
  const { store } = integration.contentProvider;
  const editorial = new Proxy((store as unknown as { editorial: Record<string, unknown> }).editorial, {
    get: (target, name) => (name === "saveFields"
      ? async (request: { entry: { recordId: string } }) => {
          if (refuse(request.entry.recordId)) throw new Error("The disk is full.");
          return await (target.saveFields as (input: unknown) => Promise<unknown>)(request);
        }
      : target[name as string]),
  });
  const guarded = new Proxy(store as unknown as Record<string, unknown>, { get: (target, name) => (name === "editorial" ? editorial : target[name as string]) }) as unknown as EntryStore;
  const notify = vi.fn();
  const state = { site, frame: { labels: defaultEditorLabels, notify }, version: signal("draft"), inspect: signal(true), query: signal(""), status: signal("all"), dialog: signal(null), entryKey: signal(entryKey(loops)), closeEntry: vi.fn() };
  const studio = { ...state, actions: createEntryActions(state as never, () => guarded) } as unknown as StudioState;
  const view = render(<InverseLinks studio={studio} entry={loops} inverse={inverse} />);
  const box = (name: string) => view.getByRole("checkbox", { name }) as HTMLInputElement;
  const save = view.getByRole("button", { name: "Save links" }) as HTMLButtonElement;
  const valuesOf = async (recordId: string) => {
    const loaded = await store.getEntry(recordId);
    if (loaded.status !== "loaded") throw new Error(`${recordId}: ${loaded.status}`);
    return loaded.record.values;
  };
  return {
    drafts: site.drafts, notify, view, box, save,
    pick: async (name: string, on: boolean) => { fireEvent.click(box(name)); await settle(); expect(box(name).checked).toBe(on); },
    press: async () => {
      fireEvent.click(save);
      await settle();
      await vi.waitFor(() => expect(save.getAttribute("aria-busy")).not.toBe("true"));
      await settle();
    },
    valuesOf,
    linksOf: async (recordId: string) => (await valuesOf(recordId))[inverse.fieldId],
  };
}

describe("links other entries hold to this one", () => {
  it("writes only the entries whose box was changed", async () => {
    const { box, pick, press, save, linksOf, notify } = await open("reference-list", { "page-services": [loops], "page-about": [question] });
    expect(["Services", "About the studio", "Journal"].map((name) => box(name).checked)).toEqual([true, false, false]);
    expect(save.disabled).toBe(true);
    await pick("Journal", true);
    await pick("Journal", false);
    expect(save.disabled).toBe(true);
    await pick("Services", false);
    await pick("About the studio", true);
    await press();
    expect([await linksOf("page-services"), await linksOf("page-about"), await linksOf("page-journal")]).toEqual([[], [question, loops], undefined]);
    expect(notify).toHaveBeenLastCalledWith("Links saved");
    expect([box("Services").checked, box("About the studio").checked, save.disabled]).toEqual([false, true, true]);
  });

  it("sets and clears a field that holds one link", async () => {
    const { pick, press, linksOf } = await open("reference", { "page-services": loops });
    await pick("Services", false);
    await pick("Journal", true);
    await press();
    expect([await linksOf("page-services"), await linksOf("page-journal")]).toEqual([undefined, loops]);
  });

  it("keeps what is typed into the other entry, and refuses where its links are being edited", async () => {
    const { drafts, pick, press, view, linksOf, valuesOf, notify } = await open("reference-list", {});
    const [services, about] = [await valuesOf("page-services"), await valuesOf("page-about")];
    drafts.edit(page("page-services"), services, { ...services, "page-title-field": "Start here" });
    drafts.edit(page("page-about"), about, { ...about, [inverse.fieldId]: [question as never] });
    await site!.indexed();
    await settle();
    await pick("Start here", true);
    await pick("About the studio", true);
    await press();
    expect(await valuesOf("page-services")).toEqual({ ...services, [inverse.fieldId]: [loops] });
    expect(drafts.get(entryKey(page("page-services")))!.values).toMatchObject({ "page-title-field": "Start here", [inverse.fieldId]: [loops] });
    expect(await linksOf("page-about")).toBeUndefined();
    expect(view.getByRole("alert").textContent).toBe('"About the studio" has unsaved changes to these links. Save or discard them first.');
    expect(notify).not.toHaveBeenCalledWith("Links saved");
  });

  it("keeps the box of an entry that could not be saved, and saves the others", async () => {
    let full = true;
    const { pick, press, box, view, linksOf } = await open("reference-list", {}, (recordId) => full && recordId === "page-services");
    await pick("Services", true);
    await pick("Journal", true);
    await press();
    expect([await linksOf("page-services"), await linksOf("page-journal")]).toEqual([undefined, [loops]]);
    expect(view.getByRole("alert").textContent).toMatch(/^"Services" was not changed\. /);
    expect(box("Services").checked).toBe(true);
    full = false;
    await press();
    expect(await linksOf("page-services")).toEqual([loops]);
    expect(view.queryByRole("alert")).toBeNull();
  });
});
