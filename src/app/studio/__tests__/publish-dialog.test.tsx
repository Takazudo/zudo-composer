import { computed, Show } from "@takazudo/zfb/zudo-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import type { SiteProject } from "../../../site-project/model/types";
import { brochurePack, brochureSite } from "../../../test/brochure-site";
import { openStudio } from "../../../test/open-studio";
import { fireEvent, settle } from "../../../test/render";
import type { ContentPublishing, PublishPlan } from "../../provider-integration";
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

async function open({ canPublish = true, apply = async () => ({ status: "applied" }), unsaved = false }: Partial<Pick<ContentPublishing, "canPublish" | "apply">> & { unsaved?: boolean } = {}) {
  const { published, saved, nameField } = edited();
  const plan: PublishPlan = { digest: "first", entries: [
    { entry: ref("course", "course-1"), change: "changed", fields: [nameField] },
    { entry: ref("course", "course-4"), change: "added", fields: [nameField] },
    { entry: ref("course", "course-3"), change: "removed", fields: [nameField] },
  ] };
  const offered = { canPublish, plan: vi.fn(async () => plan), apply: vi.fn(apply) };
  const opened = await openStudio(saved, {
    pack: createComposerComponentProvider(brochurePack), published, publishing: offered,
    children: (studio) => <Show when={computed(() => studio.dialog.value !== null)}>{() => (studio.dialog.value?.kind === "drafts"
      ? <DraftsDialog studio={studio} onClose={() => {}} onReset={() => {}} />
      : <PublishDialog studio={studio} publishing={offered} onClose={() => { studio.dialog.value = null; }} />)}</Show>,
  });
  if (unsaved) opened.studio.site.drafts.edit(ref("course", "course-2"), {}, { [nameField]: "Oils" });
  return { ...opened, plan, offered };
}

const rows = (view: { container: HTMLElement }) => [...view.container.querySelectorAll(".cms-rows li")].map((row) => row.querySelector(".cms-rows__text")!.textContent);

beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("publishing from the drafts", () => {
  it("shows what changes before it publishes exactly that", async () => {
    const { studio, view, offered } = await open({ unsaved: true });
    const refreshed = vi.spyOn(studio.site, "refreshPublished");
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("status").textContent).toBe("3 entries change in the published content."));
    expect(rows(view)).toEqual(["Life drawingCourse · Name", "EtchingCourse · New entry", "PrintmakingCourse · Removed"]);
    expect(view.getByText("Text you have not saved stays out: 1 entry.")).toBeTruthy();
    expect(offered.apply).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Publish" }));
    await vi.waitFor(() => expect(studio.dialog.value).toBeNull());
    expect(offered.apply.mock.calls).toEqual([["first"]]);
    expect(refreshed).toHaveBeenCalled();
  });

  it("reads the list again when something changed in between", async () => {
    const { studio, view, offered, plan } = await open({ apply: async (digest) => { if (digest === "first") throw Object.assign(new Error("The store moved (plan 1a2b)."), { code: "baseline-conflict" }); } });
    offered.plan.mockResolvedValueOnce(plan).mockResolvedValueOnce({ digest: "second", entries: plan.entries.slice(0, 1) });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(rows(view)).toHaveLength(3));
    fireEvent.click(view.getByRole("button", { name: "Publish" }));
    await vi.waitFor(() => expect(rows(view)).toHaveLength(1));
    expect(view.getByRole("alert").textContent).toBe("Something changed since this list was made, so nothing was published. Check the list again.");
    await vi.waitFor(() => expect((view.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(view.getByRole("button", { name: "Publish" }));
    await vi.waitFor(() => expect(studio.dialog.value).toBeNull());
    expect(offered.apply.mock.calls).toEqual([["first"], ["second"]]);
  });

  it("says when there is nothing to publish, or why the list could not be read", async () => {
    const { studio, view, offered } = await open();
    offered.plan.mockResolvedValueOnce({ digest: "none", entries: [] });
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("status").textContent).toBe("Everything saved is published already."));
    expect((view.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
    studio.dialog.value = null;
    await settle();
    offered.plan.mockRejectedValueOnce(new Error("Two entries are incomplete."));
    studio.dialog.value = { kind: "publish" };
    await vi.waitFor(() => expect(view.getByRole("alert").textContent).toBe("Two entries are incomplete."));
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
