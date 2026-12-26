import { beforeEach, describe, expect, it } from "vitest";
import type { SiteIndex } from "../../site-index";
import { areasAround, fieldUnder, readPageAreas } from "../page-areas";

const PAGE = `
  <article data-composer-target="card">
    <span class="badge">Popular</span>
    <h3><span class="name">Oil painting</span></h3>
    <p class="price">€420 <small>incl. tax</small></p>
    <p class="level">〈Level〉</p>
    <a class="ask" href="/contact">Ask about this course</a>
    <a class="teacher" href="/teachers/ito">Mio Ito</a>
    <p><b class="again">€420</b> <i>per month</i></p>
    <button data-composer-target="button"><span class="call">Oil painting</span> <small class="hint">Oil painting</small></button>
  </article>
  <p data-composer-target="seats"><span class="full">Fully booked</span></p>
  <div data-composer-target="plan" class="plan"><table><tr><td class="cell">Week 1</td></tr></table></div>`;

const FIELDS = [
  { id: "slug", key: "slug", kind: "slug", label: "Slug" },
  { id: "featured", key: "featured", kind: "boolean", label: "Popular" },
  { id: "name", key: "name", kind: "text", label: "Name" },
  { id: "price", key: "price", kind: "text", label: "Price" },
  { id: "plan", key: "plan", kind: "markdown", label: "Plan" },
  { id: "level", key: "level", kind: "text", label: "Level" },
  { id: "teacher-page", key: "teacherPage", kind: "url", label: "Teacher's page" },
  { id: "teacher", key: "teacher", kind: "text", label: "Teacher" },
  { id: "button", key: "button", kind: "text", label: "Button" },
];
const VALUES = { slug: "oil-painting", featured: true, name: "Oil painting", price: "€420", plan: "| Week 1 |\n| --- |", "teacher-page": "/teachers/ito", teacher: "Mio Ito", button: "Oil painting" };
const AREA = { nodeId: "card", fields: [{ fieldId: "slug", nodeId: "card" }, { fieldId: "name", nodeId: "card" }, { fieldId: "featured", nodeId: "card" }, { fieldId: "price", nodeId: "card" }, { fieldId: "level", nodeId: "card" }, { fieldId: "teacher-page", nodeId: "card" }, { fieldId: "teacher", nodeId: "card" }, { fieldId: "button", nodeId: "button" }] };
const SEATS = { nodeId: "seats", fields: [{ fieldId: "teacher", nodeId: "seats" }, { fieldId: "name", nodeId: "seats" }] };
const PLAN = { nodeId: "plan", fields: [{ fieldId: "name", nodeId: "title" }, { fieldId: "plan", nodeId: "plan" }] };

/** As much of a site index as finding fields on a page asks for: one course, drawn as a card and as its plan. */
const index = {
  nodes: () => ({ node: () => undefined, children: () => [] }),
  placementsOn: () => [{ entry: "course", placement: { areas: [AREA, SEATS, PLAN] } }],
  entry: () => ({ type: "courses", record: { values: VALUES } }),
  type: () => ({ model: { document: { fields: FIELDS } } }),
} as unknown as SiteIndex;

const clicked = (selector: string, under: readonly string[] = [selector]) => {
  const areas = readPageAreas(document, index, "/");
  const find = (one: string) => document.querySelector(one)!;
  return fieldUnder(areas, areasAround(areas, find(selector)), under.map(find))?.fieldId;
};

describe("the field a click on the page means", () => {
  beforeEach(() => { document.body.innerHTML = PAGE; });

  it("is the one whose words were clicked", () => {
    expect(clicked(".name")).toBe("name");
    expect(clicked(".price")).toBe("price");
  });

  it("is the empty one whose name stands in for its words", () => {
    expect(clicked(".level")).toBe("level");
  });

  it("is the one whose words were clicked where they stand for the second time", () => {
    expect(clicked(".again")).toBe("price");
  });

  it("is the one of the component around the words where two fields hold the same ones", () => {
    expect(clicked(".call")).toBe("button");
    expect(clicked(".hint")).toBe("button");
  });

  it("is the words of a link rather than its address", () => {
    expect(clicked(".teacher")).toBe("teacher");
  });

  it("is the first one with words on the card where nothing tells", () => {
    expect(clicked(".ask")).toBe("name");
    expect(clicked(".badge")).toBe("name");
  });

  it("is the first one of the type where a component shows none of its fields as words", () => {
    expect(clicked(".full")).toBe("name");
  });

  it("is the one under the pointer when a link takes the clicks of the whole card, but none of what the card covers", () => {
    expect(clicked(".name", [".price", "article"])).toBe("price");
    expect(clicked(".ask", [".cell"])).toBe("name");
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
