import { computed, Show } from "@takazudo/zfb/zudo-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import type { SiteProject } from "../../../site-project/model/types";
import { brochurePack, brochureSite } from "../../../test/brochure-site";
import { openStudio } from "../../../test/open-studio";
import { fireEvent, settle } from "../../../test/render";
import type { ContentPublishing, PublishPlan } from "../../provider-integration";
import { initializeHostedEditorLocale, type EditorLabels } from "../../editor-locale";
import { DraftsDialog } from "../list-dialogs";
import { PublishDialog } from "../publish-dialog";

const PROVIDER = "content-filesystem";
const ref = (modelId: string, recordId: string) => ({ providerId: PROVIDER, modelId, recordId });

/** The published site, and the same with one title changed, one course added and one taken away. */
function edited(): { published: SiteProject; saved: SiteProject; nameField: string } {
  const published = brochureSite();
  const saved = structuredClone(published);
  const provider = saved.providers.content[0]!;
  const nameField = provider.models.find(({ id }) => id === "course")!.document.fields.find(({ key }) => key === "name")!.id;
  const first = provider.entries.find(({ id }) => id === "course-1")!;
  first.values = { ...first.values, [nameField]: "Life drawing" };
  provider.entries = [...provider.entries.filter(({ id }) => id !== "course-3"), { ...structuredClone(first), id: "course-4", lifecycle: "draft", values: { ...first.values, [nameField]: "Etching" } }];
  return { published, saved, nameField };
}

async function open({ canPublish = true, apply = async () => ({ status: "applied" }), unsaved = false, labels, ...given }: Partial<ContentPublishing> & { labels?: EditorLabels; unsaved?: boolean; published?: SiteProject; saved?: SiteProject } = {}) {
  const { published, saved, nameField } = { ...edited(), ...given };
  const plan: PublishPlan = { digest: "first", structureChanged: false, entries: [
    { entry: ref("course", "course-1"), change: "changed", fields: [nameField] },
    { entry: ref("course", "course-4"), change: "added", fields: [nameField] },
    { entry: ref("course", "course-3"), change: "removed", fields: [nameField] },
  ] };
  const offered = { canPublish, plan: vi.fn(given.plan ?? (async () => plan)), apply: vi.fn(apply) };
  const opened = await openStudio(saved, {
    pack: createComposerComponentProvider(brochurePack), published, publishing: offered, labels,
    children: (studio) => <>
      <Show when={computed(() => studio.dialog.value?.kind === "drafts")}>{() =>
        <DraftsDialog studio={studio} onClose={() => { studio.dialog.value = null; }} onReset={() => {}} />}</Show>
      <Show when={computed(() => studio.dialog.value?.kind === "publish")}>{() =>
        <PublishDialog studio={studio} publishing={offered} onClose={() => { studio.dialog.value = null; }} />}</Show>
    </>,
  });
  if (unsaved) opened.studio.site.drafts.edit(ref("course", "course-2"), {}, { [nameField]: "Oils" });
  return { ...opened, plan, offered, saved, nameField };
}

const rows = (view: { container: HTMLElement }) => [...view.container.querySelectorAll(".cms-rows li")].map((row) => row.querySelector(".cms-rows__text")!.textContent);

beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("publishing from the drafts", () => {
  const ja = initializeHostedEditorLocale(document.implementation.createHTMLDocument().documentElement, "ja-JP");

  it("keeps Japanese review separate from applying the reviewed digest", async () => {
    const { studio, view, offered } = await open({ labels: ja, unsaved: true });
    studio.dialog.value = { kind: "drafts" };
    await settle();
    expect(view.getByRole("dialog", { name: "下書き" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "公開…" }));
    await vi.waitFor(() => {
      expect(view.getByRole("status").textContent).toBe("公開すると、3件のエントリーに変更が反映されます。");
      expect(rows(view)).toEqual(["Life drawingCourse · Name", "EtchingCourse · 新規", "PrintmakingCourse · 削除"]);
    });
    expect(view.getByText("未保存の変更は公開されません（1件）。")).toBeTruthy();
    expect(offered.apply).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "公開" }));
    await vi.waitFor(() => expect(studio.dialog.value).toBeNull());
    expect(offered.apply.mock.calls).toEqual([["first"]]);
    expect(studio.frame.toast.value).toBe("CMS に公開しました");
  });

  it("explains the admin restriction in Japanese without granting access", async () => {
    const { studio, view, offered } = await open({ labels: ja, canPublish: false });
    studio.dialog.value = { kind: "drafts" };
    await settle();
    const publish = view.getByRole("button", { name: "公開…" }) as HTMLButtonElement;
    expect([publish.disabled, publish.title]).toEqual([true, "公開できるのは管理者だけです"]);
    expect(view.getByText(/管理者が変更を公開するまで/)).toBeTruthy();
    expect(view.queryByRole("button", { name: "すべての下書きをリセット" })).toBeNull();
    expect(offered.plan).not.toHaveBeenCalled();
    expect(offered.apply).not.toHaveBeenCalled();
  });

  it("shows what changes before it publishes exactly that", async () => {
    const { studio, view, offered } = await open({ unsaved: true });
    const refreshed = vi.spyOn(studio.site, "refreshPublished");
    studio.dialog.value = { kind: "publish" };
    // The removed title comes from the published index, which can finish after the plan.
    await vi.waitFor(() => {
      expect(view.getByRole("status").textContent).toBe("3 entries change in the published content.");
      expect(rows(view)).toEqual(["Life drawingCourse · Name", "EtchingCourse · New entry", "PrintmakingCourse · Removed"]);
    });
    expect(view.getByText("Text you have not saved stays out: 1 entry.")).toBeTruthy();
    expect(offered.apply).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Publish" }));
    await vi.waitFor(() => expect(studio.dialog.value).toBeNull());
    expect(offered.apply.mock.calls).toEqual([["first"]]);
    expect(refreshed).toHaveBeenCalled();
  });

  it("keeps a stale Japanese review open and preserves host diagnostics", async () => {
    const { studio, view, offered } = await open({ labels: ja });
    offered.apply.mockRejectedValueOnce(Object.assign(new Error("Moved"), { code: "revision-conflict" }))
      .mockRejectedValueOnce(Object.assign(new Error("Heading must be unique"), { code: "invalid-value" }));
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(rows(view)).toHaveLength(3));
    const publish = view.getByRole("button", { name: "公開" });
    fireEvent.click(publish);
    await vi.waitFor(() => expect(view.getByRole("alert")).toHaveTextContent(ja.publishConflict));
    await vi.waitFor(() => expect(publish).toBeEnabled());
    fireEvent.click(publish);
    await vi.waitFor(() => expect(view.getByRole("alert")).toHaveTextContent(ja.publishRefused));
    expect(view.getByText("Heading must be unique")).toBeTruthy();
    expect(offered.apply).toHaveBeenCalledTimes(2);
    expect(studio.dialog.value?.kind).toBe("publish");
  });

  it("reads the list again when something changed in between", async () => {
    const { studio, view, offered, plan } = await open({ apply: async (digest) => { if (digest === "first") throw Object.assign(new Error("The store moved (plan 1a2b)."), { code: "baseline-conflict" }); } });
    offered.plan.mockResolvedValueOnce(plan).mockResolvedValueOnce({ ...plan, digest: "second", entries: plan.entries.slice(0, 1) });
    const readAgain = [vi.spyOn(studio.site, "refresh"), vi.spyOn(studio.site, "refreshPublished")];
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(rows(view)).toHaveLength(3));
    for (const read of readAgain) read.mockClear();
    fireEvent.click(view.getByRole("button", { name: "Publish" }));
    await vi.waitFor(() => expect(rows(view)).toHaveLength(1));
    for (const read of readAgain) expect(read).toHaveBeenCalledTimes(1);
    expect(view.getByRole("alert").textContent).toBe("Something changed since this list was made, so nothing was published. Check the list again.");
    await vi.waitFor(() => expect((view.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(view.getByRole("button", { name: "Publish" }));
    await vi.waitFor(() => expect(studio.dialog.value).toBeNull());
    expect(offered.apply.mock.calls).toEqual([["first"], ["second"]]);
  });

  it("says when there is nothing to publish, or why the list could not be read", async () => {
    const { studio, view, offered } = await open();
    offered.plan.mockResolvedValueOnce({ digest: "none", entries: [], structureChanged: false });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("status").textContent).toBe("Everything saved is published already."));
    expect((view.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
    studio.dialog.value = null;
    await settle();
    offered.plan.mockRejectedValueOnce(new Error("Two entries are incomplete."));
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("alert").textContent).toBe("Two entries are incomplete."));
  });

  it("lists every reason the site gives for refusing the content", async () => {
    const reasons = ["Course “Etching” · Address: Required.", "Course “Oils” · Text: The site has no page at /prices/."];
    const { studio, view } = await open({ plan: async () => { throw Object.assign(new Error(reasons.join("\n")), { code: "invalid-value" }); } });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("alert")).toHaveTextContent("The site refuses this content, so nothing was published."));
    expect([...view.getByRole("alert").querySelectorAll("li")].map((line) => line.textContent)).toEqual(reasons);
    expect((view.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tells what leaves the site from what only changed, and leaves out what was put back", async () => {
    const { studio, view, offered, plan } = await open();
    const [renamed] = plan.entries;
    offered.plan.mockResolvedValueOnce({ digest: "mixed", structureChanged: true, entries: [
      { ...renamed!, lifecycle: { from: "published", to: "draft" } },
      { entry: ref("course", "course-2"), change: "changed", fields: [], lifecycle: { from: "draft", to: "published" } },
      { entry: ref("course", "course-4"), change: "changed", fields: [] },
    ] });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("status").textContent).toBe("2 entries change in the published content."));
    expect(rows(view)).toEqual(["Life drawingCourse · No longer published · Name", expect.stringMatching(/Course · Published again$/)]);
    expect(view.getByText("The site's code has changed: content types, pages or rules.")).toBeTruthy();
  });

  it("publishes new content types and pages even when no entry changes", async () => {
    const { studio, view, offered } = await open();
    offered.plan.mockResolvedValueOnce({ digest: "structure", structureChanged: true, entries: [] });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("status").textContent).toBe("No entry changes. The site's code has changed: content types, pages or rules."));
    fireEvent.click(view.getByRole("button", { name: "Publish" }));
    await vi.waitFor(() => expect(offered.apply.mock.calls).toEqual([["structure"]]));
  });

  it("lists the entries that are not finished instead, and opens them", async () => {
    const { published, saved, nameField } = edited();
    for (const project of [published, saved]) project.providers.content[0]!.models.find(({ id }) => id === "course")!.document.fields.find(({ id }) => id === nameField)!.required = true;
    // One that is out, one that is new, and one someone took offline, which may stay as it is.
    const clear = (id: string, more = {}) => { const entry = saved.providers.content[0]!.entries.find((candidate) => candidate.id === id)!; Object.assign(entry, more, { values: { ...entry.values, [nameField]: "" } }); };
    clear("course-1");
    clear("course-2", { lifecycle: "draft" });
    clear("course-4");
    const { studio, view, offered } = await open({ published, saved, plan: async () => { throw Object.assign(new Error("The host refused the content (course/course-1 name: missing)."), { code: "incomplete" }); } });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("status").textContent).toBe("2 entries are not finished. Fill in their required fields first, then publish."));
    await vi.waitFor(() => expect(offered.plan).toHaveBeenCalled());
    expect([...view.container.querySelectorAll(".cms-draft-list .cms-entry__sub")].map((row) => row.textContent)).toEqual(["Missing: Name", "Missing: Name"]);
    expect(view.queryByRole("alert")).toBeNull();
    expect((view.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(view.container.querySelector('[data-entry*="course-4"]')!);
    await settle();
    expect(studio.dialog.value).toBeNull();
    expect(studio.entryKey.value).toContain("course-4");
    expect(studio.fieldId.value).toBe(nameField);
  });

  it("leaves it to the place it publishes to whether an entry may lack something", async () => {
    const { published, saved, nameField } = edited();
    for (const project of [published, saved]) project.providers.content[0]!.models.find(({ id }) => id === "course")!.document.fields.find(({ id }) => id === nameField)!.required = true;
    const second = saved.providers.content[0]!.entries.find(({ id }) => id === "course-2")!;
    second.values = { ...second.values, [nameField]: "" };
    const { studio, view, offered } = await open({ published, saved });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(rows(view)).toHaveLength(3));
    expect((view.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(false);
    studio.dialog.value = null;
    await settle();
    offered.plan.mockRejectedValueOnce(new Error("The store is busy."));
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("alert").textContent).toBe("The store is busy."));
    expect(view.container.querySelector(".cms-draft-list")).toBeNull();
  });

  it("names an entry another member added once the project is read again", async () => {
    const { studio, view, offered, saved, nameField } = await open();
    offered.plan.mockResolvedValueOnce({ digest: "theirs", structureChanged: false, entries: [{ entry: ref("course", "course-5"), change: "added", fields: [nameField] }] });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(rows(view)).toEqual(["CourseNew entry"]));
    const theirs = saved.providers.content[0]!.entries.find(({ id }) => id === "course-4")!;
    studio.site.applySaved(ref("course", "course-5"), { ...structuredClone(theirs), id: "course-5", values: { ...theirs.values, [nameField]: "Watercolour" } });
    await vi.waitFor(() => expect(rows(view)).toEqual(["WatercolourCourse · New entry"]));
  });

  it("lets only those publish, and take everyone's drafts back, who may", async () => {
    const { studio, view } = await open({ canPublish: false });
    studio.dialog.value = { kind: "drafts" };
    await settle();
    expect(view.getByRole("dialog", { name: "Drafts" })).toBeTruthy();
    expect(view.getByText(/until an admin publishes these changes\.$/)).toBeTruthy();
    const publish = view.getByRole("button", { name: "Publish…" }) as HTMLButtonElement;
    expect([publish.disabled, publish.title]).toEqual([true, "Only admins can publish"]);
    expect(view.queryByRole("button", { name: "Reset all drafts" })).toBeNull();
  });
});
