import { beforeEach, describe, expect, it } from "vitest";
import type { SiteIndex } from "../../site-index";
import { areasAround, fieldUnder, readPageAreas } from "../page-areas";

const PAGE = `
  <article data-composer-target="card">
    <span class="badge">Popular</span>
    <h3><span class="name">Oil painting</span></h3>
    <p class="price">€420 <small>incl. tax</small></p>
    <a class="ask" href="/contact">Ask about this course</a>
  </article>
  <div data-composer-target="plan" class="plan"><table><tr><td class="cell">Week 1</td></tr></table></div>`;

const FIELDS = [
  { id: "featured", key: "featured", kind: "boolean", label: "Popular" },
  { id: "name", key: "name", kind: "text", label: "Name" },
  { id: "price", key: "price", kind: "text", label: "Price" },
  { id: "plan", key: "plan", kind: "markdown", label: "Plan" },
];
const VALUES = { featured: true, name: "Oil painting", price: "€420", plan: "| Week 1 |\n| --- |" };
const AREA = { nodeId: "card", fields: [{ fieldId: "name", nodeId: "card" }, { fieldId: "featured", nodeId: "card" }, { fieldId: "price", nodeId: "card" }] };
const PLAN = { nodeId: "plan", fields: [{ fieldId: "name", nodeId: "title" }, { fieldId: "plan", nodeId: "plan" }] };

/** As much of a site index as finding fields on a page asks for: one course, drawn as a card and as its plan. */
const index = {
  nodes: () => ({ node: () => undefined, children: () => [] }),
  placementsOn: () => [{ entry: "course", placement: { areas: [AREA, PLAN] } }],
  entry: () => ({ type: "courses", record: { values: VALUES } }),
  type: () => ({ model: { document: { fields: FIELDS } } }),
} as unknown as SiteIndex;

const clicked = (selector: string) => {
  const areas = readPageAreas(document, index, "/");
  const target = document.querySelector(selector)!;
  return fieldUnder(areas, areasAround(areas, target), target)?.fieldId;
};

describe("the field a click on the page means", () => {
  beforeEach(() => { document.body.innerHTML = PAGE; });

  it("is the one whose words were clicked", () => {
    expect(clicked(".name")).toBe("name");
    expect(clicked(".price")).toBe("price");
  });

  it("is the first one of the card where nothing tells, not the one that shows no words", () => {
    expect(clicked(".ask")).toBe("name");
    expect(clicked(".badge")).toBe("name");
  });

  it("is the only one a component shows, whatever it was drawn as", () => {
    expect(clicked(".cell")).toBe("plan");
  });

  it("still marks the whole card for a field without words", () => {
    const areas = readPageAreas(document, index, "/");
    const [card] = areasAround(areas, document.querySelector(".ask")!);
    expect(areas.own(card!, "featured")).toBeNull();
    expect(areas.field(card!, "featured")).toBe(document.querySelector("article"));
  });
});
