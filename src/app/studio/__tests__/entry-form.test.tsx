import { getScope } from "@takazudo/zfb/zudo-react";
import { describe, expect, it, vi } from "vitest";
import { createNativeContentEditorial } from "../../../content/editorial";
import { TransactionalContentStore } from "../../../content/storage/filesystem/transactional-store";
import { memoryTransactions } from "../../../hosted-demo/transactions";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import type { SiteProject } from "../../../site-project/model/types";
import { brochurePack, brochurePresentation, brochureSite } from "../../../test/brochure-site";
import { openStudio, type OpenStudioOptions } from "../../../test/open-studio";
import { fireEvent, render, settle } from "../../../test/render";
import { initializeHostedEditorLocale } from "../../editor-locale";
import { SaveBar } from "../save-bar";
import { ClashDialog } from "../entry-dialogs";
import { createEntryForm } from "../entry-form";
import { entryKey } from "../entry-refs";
import { NO_ADDRESS } from "../site-index";

const pack = createComposerComponentProvider(brochurePack);
const open = async (project: SiteProject, options: OpenStudioOptions = {}) => (await openStudio(project, { pack, components: brochurePresentation, ...options })).studio;
const contentOf = (project: SiteProject) => project.providers.content[0]!;
const keyOf = (project: SiteProject, modelId: string, recordId: string) => entryKey({ providerId: contentOf(project).id, modelId, recordId });

function withTitle(project: SiteProject, title: string): SiteProject {
  const next = structuredClone(project);
  contentOf(next).entries.find((entry) => entry.id === "home-copy")!.values["home-copy-title"] = title;
  return next;
}
/** Courses belong to a season, the home page lists one of them, and each season counts on its own. */
function seasons(): SiteProject {
  const project = brochureSite();
  const { models, entries } = contentOf(project);
  models.find((model) => model.id === "course")!.document.fields.push({ id: "course-season", key: "season", label: "Season", kind: "choice", required: true, options: [{ value: "spring", label: "Spring" }, { value: "autumn", label: "Autumn" }] });
  for (const entry of entries) if (entry.modelId === "course") entry.values["course-season"] = entry.id === "course-3" ? "autumn" : "spring";
  const { mode } = project.providers.mappings[0]!.records.find((record) => record.id === "open-courses")!.document;
  if (mode.kind === "collection") mode.query.conditions = [{ fieldId: "course-season", operator: "equals", value: "spring" }];
  return project;
}

/** The project in a store whose site takes only capital-free addresses and names without "test", until its rules are lifted. */
async function ruled(project: SiteProject, options: OpenStudioOptions = {}) {
  const asked: string[] = [], rules = { lifted: false };
  const content = await TransactionalContentStore.fromRecords(memoryTransactions("content"), undefined, undefined, { validateContentField({ field, value, entry }) {
    asked.push(`${entry.id} ${field.key}`);
    if (rules.lifted) return [];
    if (field.key === "slug" && typeof value === "string" && value !== value.toLowerCase()) return [{ code: "slug", message: "Use lowercase letters" }];
    return field.key === "name" && String(value).includes("test") ? [{ code: "name", message: "Not a test, please" }] : [];
  } });
  await content.seed({ models: contentOf(project).models, entries: contentOf(project).entries });
  asked.length = 0;
  const editorial = createNativeContentEditorial({ store: content, readPublished: async () => null, provenance: { actor: { id: "writer" }, source: "content-editor" } });
  const store = { getEntry: (id: string) => content.getEntry(id), putEntry: (record: Parameters<typeof content.putEntry>[0]) => content.putEntry(record), editorial };
  return { asked, rules, content, studio: await open(project, { store: () => store, ...options }) };
}

describe("entry form", () => {
  it("says how far the values got", async () => {
    const project = brochureSite(), key = keyOf(project, "home-copy", "home-copy");
    const form = createEntryForm(await open(project), key)!;
    expect(form.stage.value).toBe("published");
    form.change("home-copy-title", "Learn to print");
    expect([form.stage.value, form.dirty.value, form.edited.value]).toEqual(["unsaved", true, true]);
    form.change("home-copy-title", "Learn to draw");
    expect([form.stage.value, form.dirty.value, form.edited.value]).toEqual(["published", false, false]);

    const saved = createEntryForm(await open(withTitle(project, "Learn to print"), { published: project }), key)!;
    expect([saved.stage.value, saved.edited.value]).toEqual(["draft", true]);
    const unknown = createEntryForm(await open(project, { published: null }), key)!;
    expect(unknown.stage.value).toBe("saved");
  });

  it("reconciles a local first save on reopen only when every stored field matches", async () => {
    const project = brochureSite(), key = keyOf(project, "course", "course-1");
    const published = structuredClone(project);
    contentOf(published).entries = contentOf(published).entries.filter((entry) => entry.id !== "course-1");
    const record = contentOf(project).entries.find((entry) => entry.id === "course-1")!;
    record.lifecycle = "draft";
    const name = `zudo-composer:entry-draft:${project.id}:${key}`;
    const reopen = async (values: typeof record.values) => createEntryForm(await open(project, {
      published,
      stored: { [name]: JSON.stringify({ version: 1, base: null, values }) },
    }), key)!;
    const same = await reopen(record.values);
    expect([same.stage.value, same.dirty.value, window.localStorage.getItem(name)]).toEqual(["draft", false, null]);
    const later = await reopen({ ...record.values, "course-name": "Typed later" });
    expect([later.stage.value, later.value("course-name").value]).toEqual(["unsaved", "Typed later"]);
    expect(window.localStorage.getItem(name)).not.toBeNull();
  });

  it("shows an unconfirmed write without resubmitting, then recognizes new edits", async () => {
    const project = brochureSite(), key = keyOf(project, "course", "course-1");
    const { studio } = await ruled(project);
    const editorial = studio.actions.store(contentOf(project).id)!.editorial!;
    const write = vi.spyOn(editorial, "saveFields").mockRejectedValue(new Error("Disconnected"));
    vi.spyOn(editorial, "readOperation").mockRejectedValue(new Error("Disconnected"));
    const form = createEntryForm(studio, key)!;
    form.change("course-name", "Changed name");
    await form.submit();
    expect([form.stage.value, form.dirty.value]).toEqual(["unconfirmed", true]);
    await form.submit();
    expect(write).toHaveBeenCalledTimes(1);
    form.change("course-name", "Edited after submission");
    expect(form.stage.value).toBe("unsaved");
    form.change("course-name", "Changed name");
    expect(form.stage.value).toBe("unconfirmed");
    await form.submit();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("keeps a deliberate clear when a refresh sees the blank Entry before the first field write", async () => {
    const project = brochureSite(), { studio, content } = await ruled(project);
    const ref = studio.site.drafts.create(contentOf(project).id, "course", {});
    const key = entryKey(ref), form = createEntryForm(studio, key)!;
    const editorial = studio.actions.store(ref.providerId)!.editorial!;
    const save = editorial.saveFields.bind(editorial);
    const write = vi.spyOn(editorial, "saveFields").mockImplementation(async (request) => {
      const blank = await content.getEntry(ref.recordId);
      if (blank.status !== "loaded") throw new Error("Missing blank Entry");
      form.change("course-name", "");
      contentOf(project).entries.push(blank.record);
      await studio.site.refresh();
      return save(request);
    });
    form.change("course-name", "Pending");
    await form.submit();
    expect(write).toHaveBeenCalledTimes(1);
    expect([form.stage.value, form.value("course-name").value]).toEqual(["unsaved", undefined]);
    expect(studio.site.drafts.get(key)).toMatchObject({ base: { "course-name": "Pending" }, values: {} });
  });

  it("keeps an edit back to the original after a committed write loses both replies", async () => {
    const project = brochureSite(), key = keyOf(project, "course", "course-1");
    const { studio, content } = await ruled(project);
    const form = createEntryForm(studio, key)!, original = form.value("course-name").value;
    const editorial = studio.actions.store(contentOf(project).id)!.editorial!;
    const save = editorial.saveFields.bind(editorial);
    const write = vi.spyOn(editorial, "saveFields").mockImplementation(async (request) => {
      form.change("course-name", original);
      await save(request);
      throw new Error("Lost response");
    });
    vi.spyOn(editorial, "readOperation").mockRejectedValue(new Error("Disconnected"));
    form.change("course-name", "Pending");
    await form.submit();
    expect([form.stage.value, form.value("course-name").value]).toEqual(["unsaved", original]);
    const name = `zudo-composer:entry-draft:${project.id}:${key}`;
    const stored = window.localStorage.getItem(name)!;
    await form.submit();
    expect(studio.dialog.value).toMatchObject({ kind: "clash", fields: ["course-name"] });
    const record = await content.getEntry("course-1");
    if (record.status !== "loaded") throw new Error("Missing Entry");
    expect(record.record.values["course-name"]).toBe("Pending");
    contentOf(project).entries = contentOf(project).entries.map((entry) => entry.id === "course-1" ? record.record : entry);
    const reopened = createEntryForm(await open(project, { stored: { [name]: stored } }), key)!;
    expect([reopened.stage.value, reopened.value("course-name").value]).toEqual(["unsaved", original]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  for (const edit of ["clear", "revert"]) {
    const deliveries = ["outstanding", "missing receipt", "lost receipt", "committed", "receipt recovered"];
    it.each(deliveries.flatMap((delivery) => ["before", "after"].map((when) => ({ delivery, when }))))(
      `preserves a ${edit} made $when reload ($delivery)`, async ({ delivery, when }) => {
        const project = brochureSite(), { studio, content } = await ruled(project);
        const providerId = contentOf(project).id;
        const ref = edit === "clear" ? studio.site.drafts.create(providerId, "course", {})
          : { providerId, modelId: "course", recordId: "course-1" };
        const key = entryKey(ref), form = createEntryForm(studio, key)!;
        const original = form.value("course-name").value;
        const store = studio.actions.store(providerId)!, editorial = store.editorial!;
        const save = editorial.saveFields.bind(editorial);
        const beforeCommit = ["outstanding", "missing receipt", "lost receipt"].includes(delivery);
        const name = `zudo-composer:entry-draft:${project.id}:${key}`;
        // A reload during the request sees only this snapshot, before any receipt lookup.
        let snapshot = "";
        const write = vi.spyOn(editorial, "saveFields").mockImplementation(async (request) => {
          if (when === "before") form.change("course-name", original);
          if (delivery === "outstanding") snapshot = window.localStorage.getItem(name)!;
          if (!beforeCommit) await save(request);
          throw new Error("Reply unavailable");
        });
        const receipt = vi.spyOn(editorial, "readOperation");
        if (delivery === "lost receipt" || delivery === "committed") receipt.mockRejectedValue(new Error("Offline"));
        form.change("course-name", "Pending");
        await form.submit();
        const read = async () => {
          const record = await content.getEntry(ref.recordId);
          if (record.status !== "loaded") throw new Error("Missing entry");
          const provider = contentOf(project);
          provider.entries = [...provider.entries.filter((item) => item.id !== ref.recordId), record.record];
        };
        await read();
        const reopened = await open(project, { store: () => store, stored: { [name]: snapshot || window.localStorage.getItem(name)! } });
        const current = createEntryForm(reopened, key)!;
        if (when === "after") {
          expect(current.value("course-name").value).toBe("Pending");
          if (beforeCommit) {
            expect(current.stage.value).toBe("unconfirmed");
            await current.submit();
            expect(write).toHaveBeenCalledTimes(1);
          }
          current.change("course-name", original);
        }
        const check = () => expect([current.stage.value, current.value("course-name").value]).toEqual(["unsaved", original]);
        check();
        if (beforeCommit) {
          await reopened.site.refresh();
          check();
          await current.submit();
          expect(current.stage.value).toBe("unconfirmed");
          expect(write).toHaveBeenCalledTimes(1);
          await save(write.mock.calls[0]![0]);
          await read();
          await reopened.site.refresh();
        }
        check();
        expect(reopened.site.drafts.get(key)?.base?.["course-name"]).toBe("Pending");
        expect(reopened.site.drafts.get(key)?.submitted).toBeUndefined();
        expect(write).toHaveBeenCalledTimes(1);
      },
    );
  }

  const merges = ["none", "same field", "other field"].flatMap((later) =>
    ["direct", "receipt", "refresh"].flatMap((via) => [false, true].map((reload) => ({ later, via, reload }))),
  );
  it.each(merges)("merges via $via with later edits to $later (reload: $reload)", async ({ later, via, reload }) => {
    const project = brochureSite(), { studio, content } = await ruled(project);
    const provider = contentOf(project), key = keyOf(project, "course", "course-1");
    const record = provider.entries.find((item) => item.id === "course-1")!;
    const form = createEntryForm(studio, key)!, store = studio.actions.store(provider.id)!;
    await content.putEntry({ ...record, values: { ...record.values, "course-slug": "remote" } });
    const editorial = store.editorial!, save = editorial.saveFields.bind(editorial);
    const write = vi.spyOn(editorial, "saveFields").mockImplementation(async (request) => {
      if (later === "same field") form.change("course-name", "Later");
      if (later === "other field") form.change("course-slug", "local");
      const result = await save(request);
      if (via === "direct") return result;
      throw new Error("Lost response");
    });
    const receipt = vi.spyOn(editorial, "readOperation");
    if (via === "refresh") receipt.mockRejectedValue(new Error("Offline"));
    form.change("course-name", "Submitted");
    await form.submit();
    expect(receipt).toHaveBeenCalledTimes(via === "direct" ? 0 : 1);
    expect(write.mock.calls[0]![0].values).toEqual({ "course-name": "Submitted" });
    const saved = await content.getEntry(record.id);
    if (saved.status !== "loaded") throw new Error("Missing entry");
    provider.entries = provider.entries.map((item) => item.id === record.id ? saved.record : item);
    const name = `zudo-composer:entry-draft:${project.id}:${key}`;
    const snapshot = window.localStorage.getItem(name);
    const active = reload ? await open(project, { store: () => store, stored: snapshot ? { [name]: snapshot } : {} }) : studio;
    if (!reload && via === "refresh") await studio.site.refresh();
    const current = reload ? createEntryForm(active, key)! : form;
    expect(current.value("course-slug").value).toBe(later === "other field" ? "local" : "remote");
    expect(current.value("course-name").value).toBe(later === "same field" ? "Later" : "Submitted");
    expect(current.dirty.value).toBe(later !== "none");
    expect(active.site.drafts.get(key)?.submitted).toBeUndefined();
    if (later === "other field") {
      await current.submit();
      expect(active.dialog.value).toMatchObject({ kind: "clash", fields: ["course-slug"], saved: { "course-slug": "remote" } });
      expect(current.value("course-slug").value).toBe("local");
      expect(await content.getEntry(record.id)).toMatchObject({ record: { values: { "course-slug": "remote" } } });
    }
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("blocks the outstanding submission after a failed read and undo", async () => {
    const project = brochureSite(), key = keyOf(project, "course", "course-1");
    const base = contentOf(project).entries.find((item) => item.id === "course-1")!.values;
    const values = { ...base, "course-name": "B" };
    const name = `zudo-composer:entry-draft:${project.id}:${key}`;
    const { studio } = await ruled(project, { stored: { [name]: JSON.stringify({ version: 1, base, values, submitted: values }) } });
    const form = createEntryForm(studio, key)!, editorial = studio.actions.store(contentOf(project).id)!.editorial!;
    const read = vi.spyOn(editorial, "readEntry").mockRejectedValueOnce(new Error("Offline"));
    const write = vi.spyOn(editorial, "saveFields");
    form.change("course-name", "C");
    await form.submit();
    expect(form.writing.value?.status).toBe("failed");
    form.change("course-name", "B");
    expect(form.stage.value).toBe("unconfirmed");
    await form.submit();
    expect(read).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });

  it("puts an Entry at the end of the group it moves to, and back in its place", async () => {
    const project = seasons();
    const form = createEntryForm(await open(project), keyOf(project, "course", "course-1"))!;
    form.change("course-season", "autumn");
    expect(form.values.value["course-order"]).toBe(4);
    form.change("course-season", "spring");
    expect(form.values.value["course-order"]).toBe(1);
    expect(form.dirty.value).toBe(false);
  });

  it("counts the Entry that joined the group a moment before", async () => {
    const project = seasons(), studio = await open(project);
    const numbers = ["course-1", "course-2"].map((id) => {
      const form = createEntryForm(studio, keyOf(project, "course", id))!;
      form.change("course-season", "autumn");
      return form.values.value["course-order"];
    });
    expect(numbers).toEqual([4, 5]);
  });

  it("waits for text that is no value yet", async () => {
    const project = brochureSite();
    const form = createEntryForm(await open(project), keyOf(project, "course", "course-1"))!;
    form.unreadable("course-order", "Enter a number.");
    expect([form.dirty.value, form.problem("course-order").value]).toEqual([true, "Enter a number."]);
    expect(await form.submit()).toMatchObject({ fieldId: "course-order", message: "Enter a number." });
    form.change("course-order", 7);
    expect(form.problem("course-order").value).toBeUndefined();
  });

  it("does not blame a new Entry for being empty, but keeps it out of the way of others", async () => {
    const project = brochureSite();
    const studio = await open(project);
    const ref = studio.site.drafts.create(contentOf(project).id, "course", {});
    const form = createEntryForm(studio, entryKey(ref))!;
    expect([form.fresh.value, form.title.value, form.live.value]).toEqual([true, "New entry", null]);
    expect(form.problems.value.some((problem) => problem.fieldId === "course-name" && problem.missing)).toBe(true);
    expect(form.problem("course-name").value).toBeUndefined();
    form.change("course-slug", "oil-painting");
    expect(form.problem("course-slug").value).toMatch(/Already in use/u);
    form.change("course-slug", "oil-painting-2");
    expect(form.problem("course-slug").value).toBeUndefined();
  });

  it("keeps an article's own page open while it has no address, or one that another article has", async () => {
    const project = brochureSite(), key = keyOf(project, "course", "course-1");
    const studio = await open(project, { at: "/sitemapper" });
    studio.openPage("/courses/figure-drawing");
    studio.openEntry(key);
    const form = createEntryForm(studio, key)!;
    const typed = async (slug: string) => {
      form.change("course-slug", slug);
      await studio.site.indexed();
      await settle();
      const { page, site } = studio;
      expect(new Set(site.index.value!.pages.map(({ pathname }) => pathname)).size).toBe(site.index.value!.pages.length);
      return { entry: page.value?.entry, pathname: page.value?.pathname, problem: page.value?.problem };
    };
    expect(await typed("oil-painting")).toEqual({ entry: key, pathname: "/courses/oil-painting/…", problem: "Another page has the same address." });
    expect(studio.site.index.value!.page("/courses/oil-painting")).toMatchObject({ entry: keyOf(project, "course", "course-2") });
    expect(await typed("oil-painting-2")).toEqual({ entry: key, pathname: "/courses/oil-painting-2" });
    expect(await typed("")).toEqual({ entry: key, pathname: "/courses/oil-painting-2", problem: NO_ADDRESS });
    expect(await typed("figure-drawing")).toEqual({ entry: key, pathname: "/courses/figure-drawing" });
  });

  it("says what the site's own rules refuse once the typing rests, and forgets it with the next letter", async () => {
    const project = brochureSite(), { studio, asked } = await ruled(project);
    const form = createEntryForm(studio, keyOf(project, "course", "course-1"))!;
    const Editor = () => { form.askRules(getScope()); return null; };
    render(<Editor />);
    form.change("course-slug", "Figure-Drawing");
    form.change("course-name", "A test");
    expect(form.problem("course-slug").value).toBeUndefined();
    await vi.waitFor(() => expect(form.problem("course-slug").value).toBe("Use lowercase letters"));
    expect(form.problems.value).toEqual([{ fieldId: "course-name", message: "Not a test, please", missing: false }, { fieldId: "course-slug", message: "Use lowercase letters", missing: false }]);
    expect(form.notes.value).toContain("2 invalid fields. Fix before saving.");
    // Only what differs from the saved Entry is asked about, once for both changes.
    expect(asked).toEqual(["course-1 name", "course-1 slug"]);
    form.change("course-slug", "figure-drawings");
    expect(form.problem("course-slug").value).toBeUndefined();
    expect(form.problem("course-name").value).toBe("Not a test, please");
  });

  it("asks a site without rules of its own only once", async () => {
    const project = brochureSite(), checkValues = vi.fn(async () => null);
    const studio = await open(project, { store: () => ({ editorial: { checkValues } }) as never });
    const key = keyOf(project, "course", "course-1");
    for (const name of ["Oils", "Prints"]) await studio.actions.askRules(key, { "course-name": name });
    expect(checkValues).toHaveBeenCalledTimes(1);
    expect(studio.actions.refusals.value.size).toBe(0);
  });

  it("shows a refused save at its fields, and saves once they are right", async () => {
    const project = brochureSite(), { studio, content } = await ruled(project);
    const form = createEntryForm(studio, keyOf(project, "course", "course-1"))!;
    form.change("course-slug", "Figure-Drawing");
    expect(await form.submit()).toEqual({ fieldId: "course-slug", message: "Use lowercase letters", missing: false });
    expect([form.dirty.value, form.stage.value, form.problem("course-slug").value]).toEqual([true, "unsaved", "Use lowercase letters"]);
    form.change("course-slug", "figure-drawings");
    expect(await form.submit()).toBeNull();
    expect(await content.getEntry("course-1")).toMatchObject({ record: { values: { "course-slug": "figure-drawings" } } });
  });

  it("asks the rules again with every save, so an old refusal stops nothing", async () => {
    const project = brochureSite(), { studio, rules, content } = await ruled(project);
    const form = createEntryForm(studio, keyOf(project, "course", "course-1"))!;
    form.change("course-name", "A test");
    expect(await form.submit()).toMatchObject({ fieldId: "course-name" });
    rules.lifted = true;
    expect(await form.submit()).toBeNull();
    expect(form.problem("course-name").value).toBeUndefined();
    expect(await content.getEntry("course-1")).toMatchObject({ record: { values: { "course-name": "A test" } } });
  });

  it("shows Japanese save and conflict controls while preserving both authors' values", async () => {
    const labels = initializeHostedEditorLocale(document.implementation.createHTMLDocument().documentElement, "ja");
    const project = brochureSite(), { studio, content } = await ruled(project, {
      labels, publishing: { canPublish: false, plan: vi.fn(), apply: vi.fn() },
    });
    const key = keyOf(project, "course", "course-1"), form = createEntryForm(studio, key)!;
    form.change("course-name", "My draft");
    const bar = render(<SaveBar form={form} labels={studio.frame.labels} onCancel={() => {}} />);
    expect(bar.getByRole("button", { name: "下書きを保存" })).toBeEnabled();
    expect(bar.getByRole("status")).toHaveTextContent("未保存");
    bar.unmount();
    const record = contentOf(project).entries.find(({ id }) => id === "course-1")!;
    await content.putEntry({ ...record, values: { ...record.values, "course-name": "Elsewhere" } });
    await form.submit();
    const clash = studio.dialog.value;
    if (clash?.kind !== "clash") throw new Error("Expected a field conflict");
    const view = render(<ClashDialog studio={studio} dialog={clash} readFiles={async () => []} onClose={() => { studio.dialog.value = null; }} />);
    expect(view.getByRole("dialog", { name: "同じ項目が別の場所でも変更されました" })).toBeTruthy();
    expect(view.getByRole("radio", { name: /自分の入力内容.*My draft/ })).toBeChecked();
    fireEvent.click(view.getByRole("radio", { name: /別の場所で保存された内容.*Elsewhere/ }));
    fireEvent.click(view.getByRole("button", { name: "下書きを保存" }));
    await vi.waitFor(() => expect(studio.frame.toast.value).toBe("下書きを保存しました"));
    expect(await content.getEntry("course-1")).toMatchObject({ record: { values: { "course-name": "Elsewhere" } } });
  });

  it("says why the answer to a clash was refused, at its field", async () => {
    const project = brochureSite(), { studio, content } = await ruled(project);
    const key = keyOf(project, "course", "course-1"), form = createEntryForm(studio, key)!;
    form.change("course-name", "A test");
    const record = contentOf(project).entries.find(({ id }) => id === "course-1")!;
    await content.putEntry({ ...record, values: { ...record.values, "course-name": "Life drawing" } });
    expect(await form.submit()).toBeNull();
    const clash = studio.dialog.value;
    if (clash?.kind !== "clash") throw new Error("Expected both names to choose from.");
    const view = render(<ClashDialog studio={studio} dialog={clash} readFiles={async () => []} onClose={() => { studio.dialog.value = null; }} />);
    fireEvent.click(view.getByRole("button", { name: "Save draft" }));
    await vi.waitFor(() => expect(studio.frame.toast.value).toBe("Not a test, please"));
    expect([studio.dialog.value, studio.focus.value, form.dirty.value]).toEqual([null, { entry: key, fieldId: "course-name" }, true]);
  });

  it("saves the rest of a draft that was typed before its type lost a field", async () => {
    const project = brochureSite(), key = keyOf(project, "course", "course-1");
    const record = contentOf(project).entries.find(({ id }) => id === "course-1")!;
    const draft = { version: 1, base: { ...record.values, "course-level": "Beginners" }, values: { ...record.values, "course-level": "Everyone", "course-name": "Life drawing" }, updatedAt: "2026-01-01T00:00:00.000Z" };
    const { studio, content } = await ruled(project, { stored: { [`zudo-composer:entry-draft:${project.id}:${key}`]: JSON.stringify(draft) } });
    const form = createEntryForm(studio, key)!;
    expect(form.dirty.value).toBe(true);
    expect(await form.submit()).toBeNull();
    expect([form.dirty.value, studio.actions.saving.value.size]).toEqual([false, 0]);
    expect(await content.getEntry("course-1")).toMatchObject({ record: { values: { ...record.values, "course-name": "Life drawing" } } });
  });

  it("leaves no blank Entry behind when the site refuses a new one", async () => {
    const project = brochureSite(), { studio, content } = await ruled(project);
    const ref = studio.site.drafts.create(contentOf(project).id, "course", {});
    const form = createEntryForm(studio, entryKey(ref))!;
    form.change("course-name", "A test");
    expect(await form.submit()).toMatchObject({ fieldId: "course-name", message: "Not a test, please" });
    expect(await content.getEntry(ref.recordId)).toMatchObject({ status: "not-found" });
    expect(await studio.actions.saveField(keyOf(project, "course", "course-1"), "course-name", "Second test")).toBe("Name: Not a test, please");
  });

  it("knows an address that names nothing", async () => {
    const project = brochureSite();
    const studio = await open(project);
    expect(createEntryForm(studio, keyOf(project, "no-such-type", "x"))).toBeNull();
    expect(createEntryForm(studio, "nonsense")).toBeNull();
    const gone = createEntryForm(studio, keyOf(project, "course", "course-9"))!;
    expect([gone.missing.value, gone.dirty.value]).toEqual([true, false]);
    await settle();
  });
});
