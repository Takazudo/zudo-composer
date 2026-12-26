import { afterEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import type { SiteProject } from "../../../site-project/model/types";
import { brochurePack, brochureSite } from "../../../test/brochure-site";
import { openStudio } from "../../../test/open-studio";
import { cleanup, settle } from "../../../test/render";
import { ContentList } from "../content-list";
import type { TrashedEntry } from "../entry-actions";

/** The courses come down to one, and every rule would only ever show the first. */
function oneCourse(): SiteProject {
  const project = brochureSite();
  const [content] = project.providers.content;
  content!.entries = content!.entries.filter(({ id }) => id !== "course-2" && id !== "course-3");
  for (const { document: { contentModel, mode } } of project.providers.mappings[0]!.records) {
    if (contentModel.recordId === "course" && mode.kind === "collection") Object.assign(mode.query, { limit: 1, conditions: [], sort: [] });
  }
  return project;
}

async function open(model: string, trash: readonly Partial<TrashedEntry>[]) {
  const asked: string[] = [];
  const { studio, view, visit } = await openStudio(oneCourse(), {
    pack: createComposerComponentProvider(brochurePack), at: `/content?provider=content-filesystem&model=${model}`,
    children: (opened) => {
      vi.spyOn(opened.actions, "removable").mockReturnValue(true);
      vi.spyOn(opened.actions, "trashed").mockImplementation(async ({ modelId }) => { asked.push(modelId); return modelId === "course" ? trash as TrashedEntry[] : []; });
      return <ContentList studio={opened} />;
    },
  });
  await settle();
  return { studio, view, visit, asked, button: () => view.getByText("Single entry").parentElement!.querySelector("button")!.getAttribute("aria-label") };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the state filters", () => {
  it("find a draft that needs attention under both, and keep it out of what is published", async () => {
    const site = brochureSite();
    const course = site.providers.content[0]!.models.find(({ id }) => id === "course")!;
    course.document.fields.find(({ key }) => key === "name")!.required = true;
    const { studio, view } = await openStudio(site, {
      pack: createComposerComponentProvider(brochurePack), published: brochureSite(), at: "/content?provider=content-filesystem&model=course",
      children: (opened) => <ContentList studio={opened} />,
    });
    const entry = site.providers.content[0]!.entries.find(({ id }) => id === "course-2")!;
    const { name, ...rest } = Object.fromEntries(Object.entries(entry.values).map(([id, value]) => [id.endsWith("name") ? "name" : id, value]));
    expect(name).toBe("Oil painting");
    studio.site.drafts.edit({ providerId: "content-filesystem", modelId: "course", recordId: "course-2" }, entry.values, rest);
    const shown = async (filter: string) => {
      view.getByRole("button", { name: new RegExp(`^${filter}`) }).click();
      await settle();
      return [...view.container.querySelectorAll("[data-entry]")].map((row) => row.getAttribute("data-entry")!.split("/").at(-1));
    };
    await vi.waitFor(() => expect(view.getByRole("button", { name: /^Draft/ })).toHaveTextContent("Draft1"));
    expect(view.getByRole("button", { name: /^Needs attention/ })).toHaveTextContent("Needs attention1");
    expect(await shown("Draft")).toEqual(["course-2"]);
    expect(await shown("Needs attention")).toEqual(["course-2"]);
    expect(await shown("Published")).toEqual(["course-1", "course-3"]);
    expect(await shown("All")).toEqual(["course-1", "course-2", "course-3"]);
  });
});

describe("a type with one entry", () => {
  it("leads to the trash only where the list came down to one", async () => {
    const list = await open("course", [{ recordId: "course-2" }]);
    await vi.waitFor(() => expect(list.button()).toBe("List options and field definitions"));
    list.view.getByRole("button", { name: "List options and field definitions" }).click();
    expect(list.studio.dialog.value).toEqual({ kind: "list-options", type: "content-filesystem/course" });
    await list.visit("/content?provider=content-filesystem&model=home-copy");
    expect(list.button()).toBe("View field definitions");
    expect(list.asked).toEqual(["course"]);
  });

  it("shows only its field definitions while nothing is in the trash", async () => {
    const list = await open("course", []);
    expect(list.asked).toEqual(["course"]);
    expect(list.button()).toBe("View field definitions");
  });
});
