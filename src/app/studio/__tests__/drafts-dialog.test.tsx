import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import type { SiteProject } from "../../../site-project/model/types";
import { brochurePack, brochureSite } from "../../../test/brochure-site";
import { openStudio } from "../../../test/open-studio";
import { DraftsDialog } from "../list-dialogs";

const SUMMARY = "course-summary";

/** Every course page is titled by its course and described by a summary that shows only in search results. */
function withSummaries(): SiteProject {
  const project = brochureSite();
  const [{ models, entries }] = project.providers.content as [SiteProject["providers"]["content"][number]];
  models.find(({ id }) => id === "course")!.document.fields.push({ id: SUMMARY, key: "summary", label: "Summary", kind: "text", required: false } as never);
  for (const entry of entries) if (entry.modelId === "course") entry.values[SUMMARY] = "A short course";
  return project;
}

beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("drafts", () => {
  it("lists an Entry for what a page shows, and its page for what only the metadata uses", async () => {
    const published = withSummaries(), saved = structuredClone(published);
    const content = saved.providers.content[0]!;
    const change = (id: string, values: Record<string, string>) => { const entry = content.entries.find((candidate) => candidate.id === id)!; entry.values = { ...entry.values, ...values }; };
    const name = content.models.find(({ id }) => id === "course")!.document.fields.find(({ key }) => key === "name")!.id;
    change("course-1", { [name]: "Life drawing" });
    change("course-2", { [SUMMARY]: "Paint what you see" });
    change("course-3", { [name]: "Etching", [SUMMARY]: "Copper and acid" });
    const { view } = await openStudio(saved, {
      pack: createComposerComponentProvider(brochurePack), published,
      pageMetadata: [{ sitemapProviderId: saved.providers.sitemaps[0]!.id, sitemapId: "main", pageId: "courses", templateId: "site-frame", providerId: content.id, modelId: "course", title: name, description: SUMMARY }],
      children: (studio) => <DraftsDialog studio={studio} onClose={() => {}} />,
    });
    const rows = [...view.container.querySelectorAll(".cms-draft-list a")].map((row) => [row.querySelector("b, .cms-entry__title")!.textContent, row.textContent!.includes("Page metadata")]);
    expect(rows).toEqual([["Life drawing", false], ["Oil painting", true], ["Etching", true], ["Etching", false]]);
  });
});
