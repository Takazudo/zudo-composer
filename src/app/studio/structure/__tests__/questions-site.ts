import { defineSite, entryRef, node } from "../../../../site-project/authoring";
import type { SiteProject } from "../../../../site-project/model/types";
import { brochurePack } from "../../../../test/brochure-site";

/** A page with a section of its own words around a list, and a list of topics that each hold their questions. */
export function questionsSite(): SiteProject {
  const site = defineSite({ id: "questions", name: "Questions", componentPack: brochurePack });
  const words = site.model({ id: "words", name: "Words", kind: "single", fields: [{ key: "title", kind: "text", label: "Title" }, { key: "note", kind: "text", label: "Note" }] });
  site.entry(words, { id: "words", values: { title: "What we teach", note: "All levels" } });
  const topic = site.model({ id: "topic", name: "Topics", kind: "collection", fields: [{ key: "label", kind: "text", label: "Label" }] });
  const question = site.model({ id: "question", name: "Question", kind: "collection", fields: [{ key: "text", kind: "text", label: "Text" }, { key: "topic", kind: "reference", label: "Topic", target: topic }] });
  const home = site.page({ id: "home-page", name: "Home page", root: [node("stack", {}, { items: [
    node("splash", { title: "" }, { art: [node("cards", {}, {}, "all-questions"), node("copy", { text: "" }, {}, "note")] }, "section"),
    node("artwork", {}, {}, "divider"),
    node("stack", {}, {}, "exams-place"),
    node("stack", {}, {}, "fees-place"),
    node("sign-up", { text: "Write to us" }, {}, "letters"),
  ] }, "page")] });
  const card = site.page({ id: "card", name: "Card", root: [node("card", { text: "" }, {}, "question")] });
  site.attach(site.mapping({ id: "all", name: "All questions", model: question, composition: card, mode: { kind: "collection" }, bindings: [{ field: "text", nodeId: "question", prop: "text" }] }), { nodeId: "all-questions", slotId: "items" });
  for (const label of ["Exams", "Fees"]) {
    const about = site.entry(topic, { id: label.toLowerCase(), values: { label } });
    for (const order of [1, 2]) site.entry(question, { id: `${about.id}-${order}`, values: { text: `${label} ${order}`, topic: entryRef(about) } });
    const part = site.page({ id: `${about.id}-topic`, name: label, root: [node("splash", { title: "" }, { art: [node("cards", {}, {}, `${about.id}-questions`)] }, `${about.id}-splash`)] });
    site.attach(site.mapping({ id: `${about.id}-list`, name: label, model: question, composition: card, mode: { kind: "collection", conditions: [{ field: "topic", operator: "equals", value: entryRef(about) }] }, bindings: [{ field: "text", nodeId: "question", prop: "text" }] }), { nodeId: `${about.id}-questions`, slotId: "items" });
    site.attach(site.mapping({ id: `${about.id}-rule`, name: `${label} topic`, model: topic, composition: part, mode: { kind: "collection", pins: [entryRef(about)], limit: 1 }, bindings: [{ field: "label", nodeId: `${about.id}-splash`, prop: "title" }] }), { nodeId: `${about.id}-place`, slotId: "items" });
  }
  const rule = site.mapping({ id: "words-rule", name: "Words rule", model: words, composition: home, bindings: [{ field: "title", nodeId: "section", prop: "title" }, { field: "note", nodeId: "note", prop: "text" }] });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", mapping: rule } });
  return site.toSiteProject();
}
