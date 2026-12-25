// A small site the way hosts really build them: a template with a header and a
// footer, sections that start with a heading, a list filled by a rule, and a
// picture. Its components only have to be declared, so nothing here renders.

import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import type { ComponentPresentation } from "../app/studio/place-names";
import { buildSiteIndex, type SiteIndexInput } from "../app/studio/site-index";
import { createComposerComponentProvider } from "../features/composer/component-provider";
import { defineSite, node } from "../site-project/authoring";
import { compileSiteProject } from "../site-project/compiler/compiler";
import type { SiteProject } from "../site-project/model/types";

const text = <const P extends string>(prop: P, label: string) => ({ prop, label, schema: { type: "string" }, editor: { kind: "text" } }) as const;
const slot = <const I extends string>(id: I, label: string) => ({ id, prop: id, label, cardinality: "many" }) as const;
const source = <const T extends string>(exportName: T) => ({ module: "brochure/components", exportKind: "named", exportName }) as const;
const common = { schemaVersion: 1, category: "Brochure", description: "" } as const;

const drawsNothing = <P,>() => (props: P): null => { void props; return null; };

interface Region { header?: unknown; main?: unknown; footer?: unknown }
interface Items { items?: unknown }
interface Words { text: string }
interface Splash { title: string; art?: unknown }

export const brochurePack = defineComponentPack({ packId: "brochure", packVersion: "1.0.0", components: [
  defineComponent<Region>()(drawsNothing<Region>(), { ...common, id: "frame", title: "Frame", source: source("Frame"), slots: [slot("header", "Header"), slot("main", "Main"), slot("footer", "Footer")] }),
  defineComponent<Items>()(drawsNothing<Items>(), { ...common, id: "stack", title: "Stack", source: source("Stack"), slots: [slot("items", "Items")] }),
  defineComponent<Items>()(drawsNothing<Items>(), { ...common, id: "cards", title: "Cards", source: source("Cards"), slots: [slot("items", "Items")] }),
  defineComponent<Words>()(drawsNothing<Words>(), { ...common, id: "card", title: "Card", source: source("Card"), defaults: { text: "" }, fields: [text("text", "Text")] }),
  defineComponent<Words>()(drawsNothing<Words>(), { ...common, id: "heading", title: "Section heading", source: source("Heading"), defaults: { text: "" }, fields: [text("text", "Text")] }),
  defineComponent<Words>()(drawsNothing<Words>(), { ...common, id: "copy", title: "Copy", source: source("Copy"), defaults: { text: "" }, fields: [text("text", "Text")] }),
  defineComponent<Splash>()(drawsNothing<Splash>(), { ...common, id: "splash", title: "Splash", source: source("Splash"), defaults: { title: "" }, fields: [text("title", "Title")], slots: [slot("art", "Art")] }),
  defineComponent<Record<never, never>>()(drawsNothing<Record<never, never>>(), { ...common, id: "artwork", title: "Artwork", source: source("Artwork") }),
  defineComponent<Words>()(drawsNothing<Words>(), { ...common, id: "sign-up", title: "Newsletter sign-up", source: source("SignUp"), defaults: { text: "" }, fields: [text("text", "Text")] }),
] });

export const brochurePresentation: ComponentPresentation = {
  frame: { transparent: true },
  stack: { transparent: true },
  heading: { labelProp: "text", heading: true },
  splash: { name: "Hero" },
};

/** Home, About and one page per course, all in one template. */
export function brochureSite(): SiteProject {
  const site = defineSite({ id: "brochure", name: "Brochure", componentPack: brochurePack });
  const template = site.template({ id: "site-frame", name: "Site frame", outlet: { target: { parentId: "frame", slotId: "main" } }, root: [
    node("frame", {}, { header: [node("copy", { text: "Brochure" }, {}, "brand")], main: [], footer: [node("copy", { text: "All rights reserved" }, {}, "legal")] }, "frame"),
  ] });
  const homeCopy = site.model({ id: "home-copy", name: "Home copy", kind: "single", fields: [{ key: "title", kind: "text", label: "Title" }, { key: "closing", kind: "text", label: "Closing line" }] });
  site.entry(homeCopy, { id: "home-copy", values: { title: "Learn to draw", closing: "Come and visit" } });
  const course = site.model({ id: "course", name: "Course", kind: "collection", fields: [
    { key: "name", kind: "text", label: "Name" }, { key: "open", kind: "boolean", label: "Open for booking" }, { key: "order", kind: "number", label: "Order" }, { key: "slug", kind: "slug", label: "Slug" },
  ] });
  for (const [order, name, open] of [[1, "Figure drawing", true], [2, "Oil painting", true], [3, "Printmaking", false]] as const) {
    site.entry(course, { id: `course-${order}`, values: { name, open, order, slug: name.toLowerCase().replaceAll(" ", "-") } });
  }

  const home = site.page({ id: "home-page", name: "Home page", template, root: [node("stack", {}, { items: [
    node("splash", { title: "" }, { art: [node("artwork", {}, {}, "splash-art")] }, "home-splash"),
    node("heading", { text: "Our courses" }, {}, "home-courses-heading"),
    node("cards", {}, {}, "home-courses"),
    node("artwork", {}, {}, "home-divider"),
    node("copy", { text: "" }, {}, "home-closing"),
    node("sign-up", { text: "Letters twice a year" }, {}, "home-sign-up"),
  ] }, "home-stack")] });
  const card = site.page({ id: "course-card", name: "Course card", root: [node("card", { text: "" }, {}, "card")] });
  const open = site.mapping({ id: "open-courses", name: "Open courses", model: course, composition: card,
    mode: { kind: "collection", conditions: [{ field: "open", operator: "equals", value: true }], sort: [{ field: "order", direction: "asc" }], limit: 6 },
    bindings: [{ field: "name", nodeId: "card", prop: "text" }] });
  site.attach(open, { nodeId: "home-courses", slotId: "items" });
  const homeRule = site.mapping({ id: "home-copy-rule", name: "Home copy rule", model: homeCopy, composition: home, bindings: [
    { field: "title", nodeId: "home-splash", prop: "title" }, { field: "closing", nodeId: "home-closing", prop: "text" },
  ] });
  const about = site.page({ id: "about-page", name: "About page", template, root: [node("stack", {}, { items: [
    node("heading", { text: "Who we are" }, {}, "about-heading"), node("copy", { text: "Two painters and a press." }, {}, "about-copy"),
    node("heading", { text: "Where to find us" }, {}, "about-place-heading"), node("copy", { text: "By the river." }, {}, "about-place"),
  ] }, "about-stack")] });
  const detail = site.page({ id: "course-page", name: "Course page", template, root: [node("stack", {}, { items: [
    node("heading", { text: "" }, {}, "course-name"), node("copy", { text: "Bring nothing." }, {}, "course-copy"),
  ] }, "course-stack")] });
  const detailRule = site.mapping({ id: "course-page-rule", name: "Course page rule", model: course, composition: detail, mode: { kind: "collection", sort: [{ field: "order", direction: "asc" }] }, bindings: [{ field: "name", nodeId: "course-name", prop: "text" }] });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", mapping: homeRule, children: [
    { id: "about", title: "About", slug: "about", page: about },
    { id: "courses", title: "Course", slug: "courses", mapping: detailRule, route: "entry-field", field: "slug" },
  ] } });
  return site.toSiteProject();
}

export async function brochureIndex(project: SiteProject, options: Partial<SiteIndexInput> = {}) {
  const provider = createComposerComponentProvider(brochurePack);
  const compiled = await compileSiteProject(project, { componentCatalog: provider.catalog, policy: "authoring-preview" });
  return buildSiteIndex({
    project, published: project, manifest: provider.manifest, components: brochurePresentation,
    routes: compiled.status === "ready" ? compiled.build.routes : compiled.routes,
    diagnostics: compiled.status === "ready" ? [] : compiled.diagnostics,
    ...options,
  });
}
