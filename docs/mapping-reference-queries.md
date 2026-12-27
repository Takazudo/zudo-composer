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

## Show a field of a named Entry

A single reference can supply several props. Use the target model’s field id.
The source field declares the provider and model. The reference supplies the
record id. The compiler checks all three before reading the value.

```ts
const bindings = [
  { field: "author", nodeId: "byline", prop: "name",
    projection: { kind: "reference-field", fieldId: authors.fieldId("name") } },
  { field: "author", nodeId: "portrait", prop: "src",
    projection: { kind: "reference-field", fieldId: authors.fieldId("avatar"), image: "url" } },
  { field: "author", nodeId: "portrait", prop: "alt",
    projection: { kind: "reference-field", fieldId: authors.fieldId("avatar"), image: "alt" } },
] satisfies BindingInput[];
```

Text, long text, Markdown, slug, URL, number and date follow the usual target
and transform rules. A number stays numeric. A date can use `date-medium`.
For an image use, choose `image: "url"` or `image: "alt"`. Use `src` for
the URL so a release pins the asset. A separate `route-link` binding can supply
the author page address. A click on a projected value opens its field on the
named Entry. **Where this appears** includes each page where the rule displays it.

## List the Entries named by the enclosing Entry

```ts
const articleTags = site.mapping({
  name: "Article tags", model: tags, composition: tagLink,
  mode: { kind: "collection", fromEnclosing: { model: articles, field: "tags" } },
  bindings: [
    { field: "name", nodeId: "link", prop: "label" },
    { field: "slug", nodeId: "link", prop: "href", transform: { kind: "prefix", prefix: "/" } },
  ],
});
site.attach(articleTags, { nodeId: "article-tags", slotId: "tags" });
```

The nearest enclosing article supplies its references, including inside a
repeated card. The lookup follows the same enclosing order described above.
A single reference supplies one item. A reference list supplies its items in
stored order. Conditions can narrow this sequence and `limit` takes its first
matches. Pins and sort are rejected. The rule cannot generate Sitemap routes
or read a page Entry from a global template. Release checks the entire relation
even when a limit hides a later item. Missing, unpublished and mistyped targets
block the build with the rule and field.

A literal text address bound to `href` remains editable. When its internal
destination disappears, the editor marks its Entry **Needs attention**.
Query strings and fragments do not change the destination page. External URLs,
fragment links and query-only links do not need a site page of their own.

## Filter data and related entries

For a card that displays a single label, give its `fromEnclosing` rule
`limit: 1`. A separate binding on the article’s tag reference list can use
`{ kind: "reference-slugs", fieldId: tags.fieldId("slug") }` to supply
space-separated filter keys in reference order. These keys are filter data.
They add no visible locations to **Where this appears**.

To list related articles, set `excludeEnclosing: true` on a collection rule
for articles. It excludes the nearest enclosing article from the same provider
before applying the limit. This requires an enclosing entry and cannot be
combined with pins or `fromEnclosing`. Both forms of enclosing list are for
attachments only, including when a Sitemap page selects a single fixed entry.
