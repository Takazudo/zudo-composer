# Lists that follow references

A list on a page is a rule in source code: a Mapping in `collection` mode. Its
`conditions` choose the Entries, and a condition can look at a `reference` or
`reference-list` field. The editor shows rules read-only under **Content rules**.

## One fixed Entry

`equals` and `not-equals` take one qualified Entry. Labels and order do not matter,
only `providerId/modelId/recordId`:

```ts
site.mapping({
  id: "exam-questions", name: "Exam questions", model: question, composition: questionCard,
  mode: { kind: "collection", conditions: [{ field: "topic", operator: "equals", value: entryRef(exams) }] },
  bindings: [{ field: "text", nodeId: "question", prop: "text" }],
});
```

`contains` does the same for a `reference-list`: the list takes the Entries that name
this one among others. `exists` takes every Entry whose reference is filled in.

The value is checked for its shape, provider and model, not for the target itself. A
reference to an Entry that is gone matches nothing. A reference cannot be sorted by.

## The Entry around the list

A page that lists topics, each with its own questions, needs one rule for the topics
and one for the questions. `refers-to-enclosing` has no value: it takes what refers to
the Entry the list stands in.

```ts
const topicPart = site.page({ id: "topic-part", name: "Topic", root: [node("topic", { title: "" }, { items: [] }, "topic")] });
const topics = site.mapping({
  id: "topics", name: "Topics", model: topic, composition: topicPart,
  mode: { kind: "collection", sort: [{ field: "order", direction: "asc" }] },
  bindings: [{ field: "label", nodeId: "topic", prop: "title" }],
});
const questions = site.mapping({
  id: "questions", name: "Questions of a topic", model: question, composition: questionCard,
  mode: { kind: "collection", conditions: [{ field: "topic", operator: "refers-to-enclosing" }] },
  bindings: [{ field: "text", nodeId: "question", prop: "text" }],
});
site.attach(topics, { nodeId: "topic-list", slotId: "items" });
site.attach(questions, { nodeId: "topic", slotId: "items" });
```

A topic that an author adds appears with its own, still empty list. Nothing in source
code has to change for it, as it would with one `equals` rule per topic.

The field decides which Entry counts. Composer looks for the type the field refers to,
from the inside out:

1. the Entries that the lists around this one repeat, the nearest first
2. the Entry its page is made from
3. the Entries that the pages above it are made from

So the comments of an article need no more than the same condition on `article`, on a
page made from each article. A `reference-list` field works the same way: the list
takes the Entries that name the enclosing one among others.

Without an Entry of that type around it, the page does not compile
(`attachment-enclosing-entry-missing`). A field that is not a reference is refused with
`attachment-unsupported-query-field`. The rule that makes the pages of a Sitemap node
stands in no Entry, so it cannot use this condition. Neither can a list in a global
template: every page shares it.

Pins still come first and bypass the conditions, so a pinned Entry shows in every
topic. See [Mapping entry identity and explicit pins](mapping-entry-identity.md).

## In the editor

- A new Entry added on a page starts in the group of the Entries beside it, for example
  in the same topic.
- **Content rules** shows all Entries that such a rule picks, list by list. "Try a
  change" uses the list that the Entry would move to.
