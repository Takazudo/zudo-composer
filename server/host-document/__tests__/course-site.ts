import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import { defineSite, node } from "../../../src/site-project/authoring";

const id = (exportName: string) => ({ module: "proof/pack", exportName, exportKind: "named" as const });

export const coursePack = defineComponentPack({ packId: "proof", packVersion: "1", components: [
  defineComponent<{ children?: unknown[] }>()((props: { children?: unknown[] }) => props.children as never, {
    id: "list", title: "List", description: "List", category: "Proof", schemaVersion: 1, source: id("List"),
    defaults: {}, fields: [], slots: [{ id: "children", prop: "children", label: "Children", cardinality: "many", accepts: ["course"] }],
  }),
  defineComponent<{ name: string; src?: string }>()((props: { name: string; src?: string }) => props.name, {
    id: "course", title: "Course", description: "Course", category: "Proof", schemaVersion: 1, source: id("Course"),
    defaults: { name: "" }, fields: [{ kind: "text", prop: "name", label: "Name" }, { kind: "text", prop: "src", label: "Photo" }],
  }),
] });

/** A home page that lists every published course, and a page for each of them. */
export function courseSite() {
  const site = defineSite({ id: "proof", name: "Proof", componentPack: coursePack });
  const model = site.model({ id: "course", name: "Course", kind: "collection", fields: [
    { key: "name", label: "Name", kind: "text" }, { key: "slug", label: "Slug", kind: "slug" }, { key: "photo", label: "Photo", kind: "url", required: false },
  ] });
  for (const [slug, name] of [["drawing", "Drawing"], ["painting", "Painting"]] as const) site.entry(model, { id: slug, values: { name, slug } });
  const card = site.page({ id: "card", name: "Course", root: [node("course", { name: "" }, {}, "course")] });
  const bindings = [{ field: "name", nodeId: "course", prop: "name" }, { field: "photo", nodeId: "course", prop: "src" }];
  const every = site.mapping({ id: "every-course", name: "Every course", model, composition: card, mode: { kind: "collection" }, bindings });
  const one = site.mapping({ id: "one-course", name: "One course", model, composition: card, mode: { kind: "collection" }, bindings });
  const home = site.page({ id: "home", name: "Home", root: [node("list", {}, { children: [] }, "courses")] });
  site.attach(every, { composition: home, nodeId: "courses", slotId: "children" });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home, children: [
    { id: "course-page", title: "Course", mapping: one, route: "entry-field", field: "slug", titleField: "name" },
  ] } });
  return site.toSiteProject();
}
