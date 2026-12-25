import { describe, expect, it } from "vitest";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import type { SiteProject } from "../../../site-project/model/types";
import { brochurePack, brochurePresentation, brochureSite } from "../../../test/brochure-site";
import { openStudio, type OpenStudioOptions } from "../../../test/open-studio";
import { settle } from "../../../test/render";
import { createEntryForm } from "../entry-form";
import { entryKey } from "../entry-refs";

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

  it("puts an Entry at the end of the group it moves to, and back in its place", async () => {
    const project = seasons();
    const form = createEntryForm(await open(project), keyOf(project, "course", "course-1"))!;
    form.change("course-season", "autumn");
    expect(form.values.value["course-order"]).toBe(4);
    form.change("course-season", "spring");
    expect(form.values.value["course-order"]).toBe(1);
    expect(form.dirty.value).toBe(false);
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
