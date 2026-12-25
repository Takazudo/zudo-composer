import { describe, expect, it } from "vitest";
import type { ContentEntryRecord } from "../../../../content/model";
import type { SiteProject } from "../../../../site-project/model/types";
import { brochureSite } from "../../../../test/brochure-site";
import { entryChanges } from "../host-pages";

function withEntries(project: SiteProject, change: (entries: readonly ContentEntryRecord[]) => readonly ContentEntryRecord[]): SiteProject {
  return { ...project, providers: { ...project.providers, content: project.providers.content.map((provider) => ({ ...provider, entries: [...change(provider.entries)] })) } };
}

describe("what the site has to draw differently", () => {
  const site = brochureSite();
  const [provider] = site.providers.content;
  const course = provider!.entries.find((entry) => entry.id === "course-1")!;

  it("names nothing while the saved records are what the page should show", () => {
    expect(entryChanges(site, site)).toEqual({ entries: [], without: [] });
    expect(entryChanges(site, structuredClone(site))).toEqual({ entries: [], without: [] });
  });

  it("sends the whole Entry for a changed value, a changed state and a new Entry", () => {
    const field = Object.keys(course.values)[0]!;
    const edited = { ...course, values: { ...course.values, [field]: "Figure drawing at night" } };
    const offline = { ...provider!.entries.find((entry) => entry.id === "course-2")!, lifecycle: "draft" as const };
    const added = { ...course, id: "course-9" };
    const next = withEntries(site, (entries) => [...entries.map((entry) => entry.id === edited.id ? edited : entry.id === offline.id ? offline : entry), added]);
    expect(entryChanges(site, next)).toEqual({ entries: [edited, offline, added].map((record) => ({ providerId: provider!.id, record })), without: [] });
  });

  it("leaves out what the page should do without", () => {
    const next = withEntries(site, (entries) => entries.filter((entry) => entry.id !== course.id));
    expect(entryChanges(site, next)).toEqual({ entries: [], without: [{ providerId: provider!.id, modelId: course.modelId, recordId: course.id }] });
  });
});
