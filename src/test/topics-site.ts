import { defineSite, entryRef, node } from "../site-project/authoring";
import type { SiteProject } from "../site-project/model/types";
import { brochurePack } from "./brochure-site";

/** A page that lists topics, and inside each topic the questions that name it. Two rules fill it, however many topics there are. */
export function topicsSite(topics: readonly string[] = ["Exams", "Fees", "Travel"]): SiteProject {
  const site = defineSite({ id: "topics", name: "Topics", componentPack: brochurePack });
  const topic = site.model({ id: "topic", name: "Topics", kind: "collection", fields: [{ key: "label", kind: "text", label: "Label" }, { key: "order", kind: "number", label: "Order" }] });
  const question = site.model({ id: "question", name: "Questions", kind: "collection", fields: [{ key: "text", kind: "text", label: "Text" }, { key: "topic", kind: "reference", label: "Topic", target: topic }, { key: "order", kind: "number", label: "Order" }] });
  topics.forEach((label, at) => {
    const about = site.entry(topic, { id: label.toLowerCase(), values: { label, order: at + 1 } });
    // The last topic has no question yet.
    if (at < topics.length - 1) for (const order of [1, 2]) site.entry(question, { id: `${about.id}-${order}`, values: { text: `${label} ${order}`, topic: entryRef(about), order } });
  });
  const home = site.page({ id: "home-page", name: "Home page", root: [node("stack", {}, {}, "topics")] });
  const part = site.page({ id: "topic-part", name: "Topic", root: [node("splash", { title: "" }, { art: [node("cards", {}, {}, "questions")] }, "part")] });
  const card = site.page({ id: "card", name: "Card", root: [node("card", { text: "" }, {}, "question")] });
  const byOrder = [{ field: "order", direction: "asc" as const }];
  site.attach(site.mapping({ id: "every-topic", name: "Every topic", model: topic, composition: part, mode: { kind: "collection", sort: byOrder }, bindings: [{ field: "label", nodeId: "part", prop: "title" }] }), { nodeId: "topics", slotId: "items" });
  site.attach(site.mapping({ id: "its-questions", name: "Its questions", model: question, composition: card, mode: { kind: "collection", conditions: [{ field: "topic", operator: "refers-to-enclosing" }], sort: byOrder }, bindings: [{ field: "text", nodeId: "question", prop: "text" }] }), { nodeId: "questions", slotId: "items" });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home } });
  return site.toSiteProject();
}
