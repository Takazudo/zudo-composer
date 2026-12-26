import { afterEach, expect, it } from "vitest";
import { createComposerComponentProvider } from "../../../features/composer/component-provider";
import { brochurePack, brochureSite } from "../../../test/brochure-site";
import { openStudio } from "../../../test/open-studio";
import { cleanup, settle } from "../../../test/render";
import { PageContent } from "../page-content";

afterEach(cleanup);

it("opens the list a page starts with, also when the page before it showed that list further down", async () => {
  const { studio, view } = await openStudio(brochureSite(), {
    pack: createComposerComponentProvider(brochurePack), children: (opened) => <PageContent studio={opened} />,
  });
  const folds = () => [...view.container.querySelectorAll(".cms-fold__toggle")].map((toggle) => toggle.textContent);
  const rows = () => [...view.container.querySelectorAll(".cms-entry-list [data-entry]")].map((row) => row.getAttribute("data-entry")!.split("/").at(-1));
  expect([folds(), rows()]).toEqual([["Course2"], []]);
  studio.openPage("/courses/oil-painting");
  await settle();
  expect([folds(), rows()]).toEqual([[], ["course-2"]]);
  studio.openPage("/");
  await settle();
  expect([folds(), rows()]).toEqual([["Course2"], []]);
});
