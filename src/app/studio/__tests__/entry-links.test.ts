import { expect, it } from "vitest";
import { brochureIndex, brochureSite } from "../../../test/brochure-site";
import { choiceNames } from "../entry-links";

it("adds the id only to choices with the same title", async () => {
  const site = brochureSite();
  const provider = site.providers.content[0]!;
  const name = provider.models.find(({ id }) => id === "course")!.document.fields.find(({ key }) => key === "name")!.id;
  const [first] = provider.entries.filter(({ modelId }) => modelId === "course");
  provider.entries.push(...["course-8", "course-9"].map((id) => ({ ...structuredClone(first!), id, values: { [name]: "" } })));
  const index = await brochureIndex(site);
  const courses = index.types.find(({ modelId }) => modelId === "course")!.entries;
  expect([...choiceNames(index, courses).values()].sort()).toEqual(["Figure drawing", "Oil painting", "Printmaking", "Untitled · course-8", "Untitled · course-9"]);
});
