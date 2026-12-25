import { expect, it } from "vitest";
import { createComposerComponentProvider } from "../../../../features/composer/component-provider";
import { brochurePack, brochurePresentation } from "../../../../test/brochure-site";
import { openStudio } from "../../../../test/open-studio";
import { fireEvent, screen, settle, within } from "../../../../test/render";
import { StructureView } from "../structure-view";
import { questionsSite } from "./questions-site";

it("shows a card for every section, also where several stand for one component", async () => {
  const { studio } = await openStudio(questionsSite(), {
    pack: createComposerComponentProvider(brochurePack),
    components: { ...brochurePresentation, splash: { place: "Heading", labelProp: "title" }, "sign-up": { place: "Letters" }, copy: { place: "Note", propPlaces: { text: "Small print" } } },
    children: (studio) => <main><StructureView studio={studio} /></main>,
  });
  const cards = () => [...screen.getByRole("main").querySelectorAll(".cms-node-info")].map((card) => card.textContent);
  expect(cards()).toEqual(["What we teachQuestion · 4 entries", "ArtworkDecoration", "HeadingTopics · 2 entries", "ExamsQuestion · 2 entries", "FeesQuestion · 2 entries", "Small printWords", "LettersSet in source code"]);

  const topics = screen.getByText("Heading").closest("details")!;
  const rules = within(topics).getAllByRole("link", { name: "Content rule", hidden: true });
  expect(rules.map((link) => new URL(link.getAttribute("href")!, "http://localhost").searchParams.get("mapping"))).toEqual(["exams-rule", "fees-rule"]);
  fireEvent.click(within(topics).getByRole("button", { name: "Locate in preview", hidden: true }));
  await settle();
  expect(studio.spot.value).toMatchObject({ pathname: "/", nodeId: studio.site.index.value!.outline("/").main[2]!.nodeId });
});
