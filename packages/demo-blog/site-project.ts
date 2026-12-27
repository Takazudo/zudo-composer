// The authored Margin Notes site (docs/demo-sites/blog.md). `zudo-composer generate`
// turns this into `site-project.json`; `zudo-composer generate --check` reports
// when the committed output disagrees. The pages are built here, and their words
// and pictures are Content, so that an author can change all of them.
// Article bodies live in content/articles/<slug>.md.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assetAuthoringUrl, defineSite, entryRef, imageUse, node } from "zudo-composer/authoring";
import type { BindingInput, CollectionModeInput, Entry, FieldInput, NodeInput, RouteInput } from "zudo-composer/site-project";
import { componentPack } from "./components/pack";

const packageRoot = import.meta.dirname;

// Asset record ids in the committed cms/assets store (seeded from images-src/manifest.json).
const ASSET_IDS = {
  "avatar-mina-okafor.webp": "assets-525defc4-6eb4-42da-8e0f-31276503cc9a",
  "avatar-teodor-lindqvist.webp": "assets-b36741ff-7dd4-4c15-9135-25c274e61e39",
  "cover-half-finished-list.webp": "assets-70f66e49-6960-4c05-a6c9-6574cd0f6b9b",
  "cover-sharpen.webp": "assets-7db0ed41-a622-4acf-ac08-e8b1a888d9a4",
  "cover-one-thing.webp": "assets-8eb1c7be-6575-4ab5-9570-387c3c496145",
  "cover-notes-survive.webp": "assets-df4f36c8-c6d6-4477-9857-9e113f977559",
  "cover-unfinished-drafts.webp": "assets-cb66ffdb-9e19-4b89-97c0-7ec9c0857bf1",
  "cover-quiet-hour.webp": "assets-ec164add-dbb0-47ae-b50f-e54f783f1a2e",
  "cover-repairable-tools.webp": "assets-ef74294b-4999-49e7-b44f-72c9fcec23a8",
  "cover-reading-slowly.webp": "assets-e788cb9d-a98f-4818-be0e-993300c6a1f9",
} as const;

type ImageName = keyof typeof ASSET_IDS;
// The about page's cover appears in Markdown body text, which has no asset-use destination.
const assetUrl = (file: ImageName): string => assetAuthoringUrl(ASSET_IDS[file]);
const shareImage = (file: ImageName) => imageUse(ASSET_IDS[file], "", { decorative: true });
const articleBody = (slug: string): string => readFileSync(resolve(packageRoot, "content/articles", `${slug}.md`), "utf8").trim();

const site = defineSite({ id: "demo-blog", name: "Margin Notes", componentPack });

// ── Content models ──────────────────────────────────────────────────────────

const text = (key: string, label?: string): FieldInput => ({ key, kind: "text", ...(label ? { label } : {}) });
const long = (key: string, label?: string): FieldInput => ({ key, kind: "long-text", ...(label ? { label } : {}) });
const order: FieldInput = { key: "order", kind: "number" };

// What a page says in search results and shared links beyond its own text.
// `page-metadata.ts` ties these fields to the pages.
const sharingFields: FieldInput[] = [
  { key: "keywords", kind: "text", required: false },
  { key: "socialTitle", kind: "text", required: false },
  { key: "socialDescription", kind: "long-text", required: false },
  { key: "socialImage", kind: "asset-use", use: "image", required: false },
];

const pageCopy = site.model({
  name: "Page copy",
  kind: "collection",
  description: "The search and sharing text of the pages that no other content type describes.",
  fields: [
    { key: "title", kind: "text", label: "Page title" },
    { key: "description", kind: "long-text", required: false },
    ...sharingFields,
  ],
});

const authors = site.model({
  name: "Authors",
  kind: "collection",
  description: "The journal's two writers.",
  fields: [
    { key: "name", kind: "text" },
    { key: "slug", kind: "slug" },
    { key: "bio", kind: "long-text" },
    { key: "avatar", kind: "asset-use", use: "image", label: "Avatar", required: true },
    ...sharingFields,
  ],
});

const tags = site.model({
  name: "Tags",
  kind: "collection",
  description: "The threads the essays follow. Every tag is a page of its own.",
  fields: [text("name"), { key: "slug", kind: "slug" }, long("intro"), { key: "description", kind: "long-text", required: false }, order, ...sharingFields],
});

const articles = site.model({
  name: "Articles",
  kind: "collection",
  description: "Essays with an author and an ordered list of tags.",
  fields: [
    { key: "title", kind: "text" },
    { key: "slug", kind: "slug" },
    { key: "intro", kind: "long-text" },
    { key: "cover", kind: "asset-use", use: "image", label: "Cover", required: true },
    { key: "body", kind: "markdown" },
    { key: "date", kind: "date" },
    { key: "author", kind: "reference", target: authors },
    { key: "tags", kind: "reference-list", target: tags },
    ...sharingFields,
  ],
});

const comments = site.model({
  name: "Comments",
  kind: "collection",
  description: "Prefilled mock comments. The comment form never writes here.",
  fields: [
    { key: "name", kind: "text" },
    { key: "date", kind: "date" },
    { key: "body", kind: "long-text" },
    { key: "article", kind: "reference", target: articles },
    { key: "order", kind: "number" },
  ],
});

// A list of one: a page that already takes its own words from another type can
// still show it in a slot, which a `single` type cannot fill.
const siteCopy = site.model({
  name: "Site copy",
  kind: "collection",
  description: "The words that several pages share. It holds one entry.",
  fields: [
    text("newsletterHeading"), long("newsletterLead"), text("newsletterButton"), text("newsletterDone", "Newsletter text after sending"),
    text("relatedHeading", "Heading above more essays"), text("essaysHeading", "Heading above an author's essays"),
    text("commentsHeading"), text("commentsEmpty", "Text without comments"),
    text("commentFormHeading"), text("commentButton"), text("commentDone", "Comment text after sending"), text("commentNote"),
    long("smallPrint"), text("creditLabel", "Credit link"),
  ],
});

const navigationLinks = site.model({
  name: "Navigation links",
  kind: "collection",
  description: "The links in the header and the footer of every page.",
  fields: [text("label"), text("href", "Address"), { key: "inHeader", kind: "boolean" }, { key: "inFooter", kind: "boolean" }, order],
});

const homeContent = site.model({
  name: "Home content",
  kind: "single",
  fields: [text("heroHeading"), long("heroLead"), text("heroLink"), text("latestEyebrow"), text("latestHeading"), text("note")],
});

const articlesContent = site.model({
  name: "Articles content",
  kind: "single",
  fields: [text("eyebrow"), text("heading"), long("intro")],
});

const authorsContent = site.model({
  name: "Authors content",
  kind: "single",
  fields: [text("heading"), long("intro")],
});

const newsletterContent = site.model({
  name: "Newsletter content",
  kind: "single",
  fields: [text("eyebrow"), text("heading"), long("intro"), { key: "body", kind: "markdown" }, text("note")],
});

const about = site.model({
  name: "About",
  kind: "single",
  fields: [
    text("eyebrow"), text("heading"), long("intro"), { key: "body", kind: "markdown" },
    text("boxHeading"), { key: "boxText", kind: "markdown" },
  ],
});

// ── Entries ─────────────────────────────────────────────────────────────────

interface AuthorInput { name: string; slug: string; bio: string; avatar: ImageName; avatarAlt: string }

const authorInputs = {
  mina: {
    name: "Mina Okafor",
    slug: "mina-okafor",
    bio: "Mina writes about attention and the small daily habits that protect it. She keeps one thing on her desk and a pencil in every book.",
    avatar: "avatar-mina-okafor.webp",
    avatarAlt: "Abstract painterly avatar in ochre and cream",
  },
  teodor: {
    name: "Teodor Lindqvist",
    slug: "teodor-lindqvist",
    bio: "Teodor trained as a joiner and now works mostly in text. He writes about tools, maintenance and the craft of doing one thing well.",
    avatar: "avatar-teodor-lindqvist.webp",
    avatarAlt: "Abstract painterly avatar in slate blue and cream",
  },
} satisfies Record<string, AuthorInput>;

const authorEntries = Object.fromEntries(Object.entries(authorInputs).map(([key, author]) => [key, site.entry(authors, {
  id: `author-${author.slug}`,
  values: { name: author.name, slug: author.slug, bio: author.bio, avatar: imageUse(ASSET_IDS[author.avatar], author.avatarAlt) },
})])) as Record<keyof typeof authorInputs, Entry>;

const tagInputs = {
  craft: {
    name: "Craft", intro: "How good work gets made: sharpening, drafting and reading with a pencil.",
    description: "Essays on how good work gets made: sharpening, drafting and reading with a pencil.", keywords: "craft, drafting, sharpening",
  },
  attention: {
    name: "Attention", intro: "Where attention goes, and the small daily habits that protect it.",
    description: "Essays on where attention goes, and the small daily habits that protect it.", keywords: "attention, focus, habits",
  },
  tools: {
    name: "Tools", intro: "Choosing, maintaining and repairing the things we work with.",
    description: "Essays on choosing, maintaining and repairing the things we work with.", keywords: "tools, repair, maintenance",
  },
};
type Tag = keyof typeof tagInputs;
const tagEntries = Object.fromEntries(Object.entries(tagInputs).map(([slug, values], index) => [slug, site.entry(tags, {
  id: `tag-${slug}`, values: { ...values, slug, order: index + 1 },
})])) as Record<Tag, Entry>;

interface ArticleInput {
  slug: string;
  title: string;
  intro: string;
  author: keyof typeof authorInputs;
  tags: [Tag, ...Tag[]];
  date: string;
  cover: ImageName;
  alt: string;
  caption: string;
}

const articleInputs: ArticleInput[] = [
  {
    slug: "the-half-finished-list", title: "The half-finished list", author: "mina", tags: ["attention"], date: "2026-03-04",
    intro: "Half of every to-do list survives the day. Reading what is left, instead of counting what is done, turns out to be the useful part.",
    cover: "cover-half-finished-list.webp", alt: "A handwritten to-do list with half its items crossed out and a pencil across it",
    caption: "A morning list at six in the evening.",
  },
  {
    slug: "sharpen-before-you-cut", title: "Sharpen before you cut", author: "teodor", tags: ["craft", "tools"], date: "2026-03-18",
    intro: "The first lesson at a woodworking bench was an afternoon at the whetstone. It is still the lesson I use most, and rarely on steel.",
    cover: "cover-sharpen.webp", alt: "A wet whetstone beside a chisel on a wooden bench",
    caption: "Ten minutes at the stone, then back to the wood.",
  },
  {
    slug: "a-desk-with-one-thing-on-it", title: "A desk with one thing on it", author: "mina", tags: ["attention"], date: "2026-04-01",
    intro: "For a month I kept a single object on my desk. The short walk to swap it for another changed how often I switched tasks.",
    cover: "cover-one-thing.webp", alt: "A bare wooden desk with one closed notebook in the centre",
    caption: "One notebook, chosen on purpose.",
  },
  {
    slug: "notes-that-survive-the-week", title: "Notes that survive the week", author: "teodor", tags: ["tools"], date: "2026-04-15",
    intro: "Most notes should be thrown away by Friday. The few that deserve to last have a few things in common, and a box of index cards holds them well.",
    cover: "cover-notes-survive.webp", alt: "A stack of index cards in a binder clip with one card pulled out",
    caption: "The week's keepers, one idea per card.",
  },
  {
    slug: "why-drafts-should-look-unfinished", title: "Why drafts should look unfinished", author: "mina", tags: ["craft"], date: "2026-05-06",
    intro: "How finished a draft looks decides what people will say about it. Early on, pencil and grey boxes invite the conversation that matters.",
    cover: "cover-unfinished-drafts.webp", alt: "Pencil sketch pages with erasing marks and margin notes, fanned out",
    caption: "Crossings-out left in on purpose.",
  },
  {
    slug: "the-quiet-hour", title: "The quiet hour", author: "teodor", tags: ["attention"], date: "2026-05-20",
    intro: "An hour before the day begins, with no task attached to it. It is the most productive hour I have, and I do almost nothing in it.",
    cover: "cover-quiet-hour.webp", alt: "An empty chair beside a window at dawn with a steaming cup on the sill",
    caption: "Seven o'clock, before anyone else has a claim on the day.",
  },
  {
    slug: "choosing-tools-you-can-repair", title: "Choosing tools you can repair", author: "teodor", tags: ["tools", "craft"], date: "2026-06-10",
    intro: "A cracked pen feed, a few coins and an evening at the kitchen table. A tool you can fix is a tool you understand.",
    cover: "cover-repairable-tools.webp", alt: "A fountain pen disassembled into parts on a cloth beside a small screwdriver",
    caption: "Every part of a pen that outlived its first owner.",
  },
  {
    slug: "reading-slowly-on-purpose", title: "Reading slowly on purpose", author: "mina", tags: ["attention", "craft"], date: "2026-06-24",
    intro: "I read fewer books last year than in a decade and remember more of them. The change was a pencil and no page target.",
    cover: "cover-reading-slowly.webp", alt: "An open book with a ribbon bookmark and folded reading glasses on the page",
    caption: "Leave the ribbon at the line where you stopped.",
  },
];

const articleEntries = new Map<string, Entry>(articleInputs.map((article) => {
  const body = articleBody(article.slug);
  return [article.slug, site.entry(articles, {
    id: `article-${article.slug}`,
    values: {
      title: article.title,
      slug: article.slug,
      intro: article.intro,
      cover: imageUse(ASSET_IDS[article.cover], article.alt, { caption: article.caption }),
      body,
      date: article.date,
      author: entryRef(authorEntries[article.author]),
      tags: article.tags.map((tag) => entryRef(tagEntries[tag])),
      keywords: article.tags.join(", "),
      socialImage: shareImage(article.cover),
    },
  })];
}));

const commentInputs: { article: string; name: string; date: string; body: string }[] = [
  { article: "the-half-finished-list", name: "Hana", date: "2026-03-05", body: "Asking \"why is this still here?\" instead of counting what got done is such a small change. I tried it last night and found three items that were never mine to do." },
  { article: "the-half-finished-list", name: "Joel P.", date: "2026-03-07", body: "Rewriting leftovers by hand is the part I'll steal. Copy-paste made my list a museum too." },
  { article: "sharpen-before-you-cut", name: "Ruth", date: "2026-03-19", body: "\"Stop sharpening when it cuts\" is going on a card above my desk. I lose far too many afternoons rebuilding my setup instead of using it." },
  { article: "sharpen-before-you-cut", name: "Marco", date: "2026-03-22", body: "The Friday card box for dull edges is a lovely idea. Fixing things mid-task always costs me twice." },
  { article: "sharpen-before-you-cut", name: "Anneke", date: "2026-03-30", body: "As a furniture maker I can confirm the forearm test. The rest of the essay made me look at my inbox rules differently." },
  { article: "a-desk-with-one-thing-on-it", name: "Sol", date: "2026-04-03", body: "The walk across the room is the genius part. Friction in the right place instead of none anywhere." },
  { article: "notes-that-survive-the-week", name: "Priya", date: "2026-04-16", body: "Letting the scrap pad go to the recycling without review sounds terrifying and freeing at the same time. Trying it this Friday." },
  { article: "why-drafts-should-look-unfinished", name: "Dev", date: "2026-05-08", body: "We started sharing wireframes in pencil after reading this, and the feedback moved from button colours to whether the page should exist at all. Exactly right." },
  { article: "the-quiet-hour", name: "Lucia", date: "2026-05-21", body: "Mine is twenty minutes on the balcony after the kids are asleep. Same rules, same effect." },
  { article: "the-quiet-hour", name: "Tom", date: "2026-05-25", body: "No agenda is the hard part. I keep trying to turn it into planning time and it stops working immediately, just as you say." },
  { article: "choosing-tools-you-can-repair", name: "Ines", date: "2026-06-12", body: "\"Can I get my work out in a plain format?\" should be the first question for every piece of software. Thanks for the checklist." },
  { article: "reading-slowly-on-purpose", name: "Kwame", date: "2026-06-26", body: "Saying what a chapter was about before moving on has doubled how much I keep. Five books this year so far, and I can talk about every one." },
];

commentInputs.forEach((comment, index) => {
  const article = articleEntries.get(comment.article);
  if (!article) throw new Error(`Comment ${index + 1} names an unknown article "${comment.article}".`);
  site.entry(comments, {
    id: `comment-${String(index + 1).padStart(2, "0")}`,
    values: { name: comment.name, date: comment.date, body: comment.body, article: entryRef(article), order: index + 1 },
  });
});

site.entry(about, {
  id: "about-margin-notes",
  values: {
    eyebrow: "About",
    heading: "About Margin Notes",
    intro: "A two-author journal about working with attention: short essays on craft, focus and the tools that hold up.",
    body: [
      `![A bare wooden desk with one closed notebook in the centre](${assetUrl("cover-one-thing.webp")} "Where most of these essays start.")`,
      "Margin Notes is written by Mina Okafor and Teodor Lindqvist. Mina writes mostly about attention: the lists, desks and reading habits that decide where a day goes. Teodor writes mostly about tools and craft: sharpening, repairing, and the notes that make work repeatable.",
      "## What we write about",
      "Every essay is short enough to read in one sitting and tries to leave you with one thing to try. The three threads run into each other constantly:",
      "- **Craft** — how good work gets made, slowly and on purpose.\n- **Attention** — where it goes, and the small habits that protect it.\n- **Tools** — choosing, maintaining and repairing the things we work with.",
      "## How often",
      "Roughly one essay a fortnight. If you would rather have them arrive than come looking, [the Sunday note](/newsletter) sends the newest one each week.",
    ].join("\n\n"),
    boxHeading: "About this site",
    boxText: "Margin Notes is a demo site built with [zudo-composer](https://zudo-composer.zudolab.dev). The essays are real; the comments, forms and newsletter are mocks that keep nothing.",
  },
});

const DEMO_NOTE = "Demo — no data is sent.";

site.entry(siteCopy, {
  id: "site-copy",
  values: {
    newsletterHeading: "The Sunday note",
    newsletterLead: "One short letter a week with the newest essay and one thing worth reading slowly. Nothing else.",
    newsletterButton: "Subscribe",
    newsletterDone: "Subscribed locally — this demo keeps nothing.",
    relatedHeading: "Keep reading",
    essaysHeading: "Essays",
    commentsHeading: "Comments",
    commentsEmpty: "No comments yet. Be the first.",
    commentFormHeading: "Leave a comment",
    commentButton: "Post comment",
    commentDone: "Posted locally — this demo keeps nothing.",
    commentNote: DEMO_NOTE,
    smallPrint: "Margin Notes is a two-author journal about working with attention: short essays on craft, focus and the tools that hold up.",
    creditLabel: "Built with zudo-composer",
  },
});

const NAVIGATION: [id: string, label: string, href: string, inHeader: boolean, inFooter: boolean][] = [
  ["articles", "Articles", "/articles", true, false],
  ["craft", "Craft", "/craft", true, false],
  ["attention", "Attention", "/attention", true, false],
  ["tools", "Tools", "/tools", true, false],
  ["about", "About", "/about", true, true],
  ["authors", "Authors", "/authors", false, true],
  ["newsletter", "Newsletter", "/newsletter", false, true],
];
NAVIGATION.forEach(([id, label, href, inHeader, inFooter], index) => site.entry(navigationLinks, {
  id: `navigation-${id}`, values: { label, href, inHeader, inFooter, order: index + 1 },
}));

site.entry(homeContent, {
  id: "home-content",
  values: {
    heroHeading: "Notes from the margin",
    heroLead: "Short essays on craft, focus and the tools that hold up — written slowly, by two people who would rather do one thing well.",
    heroLink: "About the journal",
    latestEyebrow: "Latest",
    latestHeading: "Recent essays",
    note: DEMO_NOTE,
  },
});

site.entry(articlesContent, {
  id: "articles-content",
  values: { eyebrow: "Archive", heading: "All articles", intro: "Every essay, newest first. Filter by the thread you are following." },
});

site.entry(authorsContent, {
  id: "authors-content",
  values: { heading: "Authors", intro: "Margin Notes has two writers. Each essay is signed." },
});

site.entry(newsletterContent, {
  id: "newsletter-content",
  values: {
    eyebrow: "Newsletter",
    heading: "The Sunday note",
    intro: "One short letter a week, on Sunday morning.",
    body: [
      "Each Sunday the note brings the newest essay, one passage from a book we are reading slowly, and one small thing to try in the week ahead. It is short enough to read with the first cup of tea.",
      "There is no tracking, no sponsor and no second email. If a week has nothing worth sending, nothing is sent.",
    ].join("\n\n"),
    note: DEMO_NOTE,
  },
});

const pageCopyInputs: { id: string; title: string; description: string; keywords: string; image?: ImageName }[] = [
  {
    id: "page-home", title: "Margin Notes: essays on craft, attention and tools",
    description: "Short essays on craft, focus and the tools that hold up, written slowly by two people who would rather do one thing well.",
    keywords: "essays, craft, attention, tools",
  },
  { id: "page-articles", title: "All articles", description: "Every Margin Notes essay, newest first. Follow one thread: craft, attention or tools.", keywords: "essays, archive" },
  { id: "page-authors", title: "Authors", description: "Margin Notes is written by Mina Okafor and Teodor Lindqvist, and each essay is signed.", keywords: "authors, Mina Okafor, Teodor Lindqvist" },
  {
    id: "page-about", title: "About the journal",
    description: "Who writes Margin Notes, the three threads it follows and how often a new essay appears.",
    keywords: "about, journal, essays", image: "cover-one-thing.webp",
  },
  { id: "page-newsletter", title: "The Sunday note", description: "One short letter a week: the newest essay, a passage worth reading slowly and one small thing to try.", keywords: "newsletter, weekly letter" },
];

for (const { id, title, description, keywords, image } of pageCopyInputs) {
  site.entry(pageCopy, { id, values: { title, description, keywords, ...(image ? { socialImage: shareImage(image) } : {}) } });
}

// ── Global frame ────────────────────────────────────────────────────────────

/** Fills the props of one node, each from the field named for it. */
const fill = (nodeId: string, props: Record<string, string>): BindingInput[] => Object.entries(props).map(([prop, field]) => ({ field, nodeId, prop }));
const picture = (nodeId: string, field: string): BindingInput[] => [
  { field, nodeId, prop: "src", projection: { kind: "asset-url" } },
  { field, nodeId, prop: "alt", projection: { kind: "asset-text", field: "alt" } },
];
/** Holds one shared block where a page or the template has no slot of its own for it. */
const holder = (id: string) => node("blog.stack", { gap: "md" }, {}, id);
const inOrder = { kind: "collection" as const, sort: [{ field: "order", direction: "asc" as const }] };

const frame = site.template({
  name: "Site frame",
  root: [
    node("blog.header", { brand: "Margin Notes", brandHref: "/" }, {}, "frame-header"),
    node("blog.container", { width: "page" }, {}, "frame-main"),
    holder("frame-footer"),
  ],
  outlet: { target: { parentId: "frame-main", slotId: "content" } },
});

const navigationLink = site.page({ name: "Navigation link", root: [node("blog.nav-link", {}, {}, "navigation-link")] });
const navigationIn = (name: string, field: "inHeader" | "inFooter") => site.mapping({
  name,
  model: navigationLinks,
  composition: navigationLink,
  mode: { ...inOrder, conditions: [{ field, operator: "equals", value: true }] },
  bindings: fill("navigation-link", { label: "label", href: "href" }),
});

// What several pages share, each filled from the one entry of "Site copy".
const shared = (name: string, root: NodeInput[], bindings: BindingInput[]) => site.mapping({
  name,
  model: siteCopy,
  composition: site.page({ name, root }),
  mode: { kind: "collection", limit: 1 },
  bindings,
});
const heading = (id: string) => node("blog.section-heading", { eyebrow: "", as: "h2" }, {}, id);
const footer = shared("Footer", [node("blog.footer", { creditHref: "https://zudo-composer.zudolab.dev" }, {}, "footer")], fill("footer", { smallPrint: "smallPrint", creditLabel: "creditLabel" }));
const newsletter = shared("Newsletter box", [node("blog.newsletter", {}, {}, "newsletter")],
  fill("newsletter", { heading: "newsletterHeading", lead: "newsletterLead", buttonLabel: "newsletterButton", successText: "newsletterDone" }));
const relatedHeading = shared("More essays heading", [heading("related-heading")], fill("related-heading", { heading: "relatedHeading" }));
const essaysHeading = shared("Essays heading", [heading("essays-heading")], fill("essays-heading", { heading: "essaysHeading" }));
const discussion = shared("Discussion", [
  heading("comments-heading"),
  node("blog.comment-list", {}, {}, "comments"),
  node("blog.comment-form", {}, {}, "comment-form"),
  node("blog.demo-note", {}, {}, "comment-note"),
], [
  ...fill("comments-heading", { heading: "commentsHeading" }),
  ...fill("comments", { emptyText: "commentsEmpty" }),
  ...fill("comment-form", { heading: "commentFormHeading", buttonLabel: "commentButton", successText: "commentDone" }),
  ...fill("comment-note", { text: "commentNote" }),
]);

site.attach(navigationIn("Header link", "inHeader"), { nodeId: "frame-header", slotId: "nav" }, "header-links");
site.attach(footer, { nodeId: "frame-footer", slotId: "content" }, "frame-footer");
site.attach(navigationIn("Footer link", "inFooter"), { nodeId: "footer", slotId: "nav" }, "footer-links");

// ── Item compositions (detached; one per list kind) ────────────────────────

const articleCard = site.page({ name: "Article card", root: [node("blog.article-card", {}, {}, "article-card")] });
const authorCardItem = site.page({ name: "Author card", root: [node("blog.author-card", { variant: "inline" }, {}, "author-card")] });
const commentItem = site.page({ name: "Comment", root: [node("blog.comment", {}, {}, "comment")] });

const byDateDesc = [{ field: "date", direction: "desc" as const }];

/** One mapping per distinct query: the query lives on the mapping, the card composition is shared. */
const cardMapping = (name: string, mode: Omit<CollectionModeInput, "kind">) => site.mapping({
  name,
  model: articles,
  composition: articleCard,
  mode: { kind: "collection", sort: byDateDesc, ...mode },
  bindings: [
    ...fill("article-card", { title: "title", slug: "slug", intro: "intro" }),
    { field: "slug", nodeId: "article-card", prop: "href", transform: { kind: "prefix", prefix: "/articles/" } },
    { field: "date", nodeId: "article-card", prop: "date", transform: { kind: "date-medium" } },
    ...picture("article-card", "cover"),
    { field: "tags", nodeId: "article-card", prop: "filterSlugs", projection: { kind: "reference-slugs", fieldId: tags.fieldId("slug") } },
  ],
});

const tagRule = (variant: "filter" | "link" | "heading" | "card") => site.mapping({
  name: `Tag ${variant}`,
  model: tags,
  composition: site.page({ name: `Tag ${variant}`, root: [node("blog.tag", { variant }, {}, `tag-${variant}`)] }),
  mode: variant === "filter" ? inOrder : {
    kind: "collection", fromEnclosing: { model: articles, field: "tags" }, limit: variant === "link" ? 1000 : 1,
  },
  bindings: fill(`tag-${variant}`, variant === "card" || variant === "heading" ? { label: "name" } : { label: "name", slug: "slug" }),
});
site.attach(tagRule("card"), { nodeId: "article-card", slotId: "tags" });

const allCards = cardMapping("Article cards all", {});
const relatedCards = cardMapping("Article cards related", { excludeEnclosing: true, limit: 3 });
const authorArticleCards = cardMapping("Article cards by author", { conditions: [{ field: "author", operator: "refers-to-enclosing" }] });
// The one list for every tag: each page takes the articles that name its own tag.
const tagCards = cardMapping("Article cards by tag", { conditions: [{ field: "tags", operator: "refers-to-enclosing" }] });

const authorCards = site.mapping({
  name: "Author cards",
  model: authors,
  composition: authorCardItem,
  mode: { kind: "collection", sort: [{ field: "name", direction: "asc" }] },
  bindings: [
    ...fill("author-card", { name: "name", bio: "bio" }),
    { field: "slug", nodeId: "author-card", prop: "href", transform: { kind: "prefix", prefix: "/authors/" } },
    ...picture("author-card", "avatar"),
  ],
});

const commentMapping = site.mapping({
  name: "Comments",
  model: comments,
  composition: commentItem,
  mode: { ...inOrder, conditions: [{ field: "article", operator: "refers-to-enclosing" }] },
  bindings: [
    ...fill("comment", { name: "name", body: "body" }),
    { field: "date", nodeId: "comment", prop: "date", transform: { kind: "date-medium" } },
  ],
});
// The article around it is the one of the page that shows the discussion.
site.attach(commentMapping, { nodeId: "comments", slotId: "comments" }, "article-comments");

// ── Pages ───────────────────────────────────────────────────────────────────

const homePage = site.page({
  name: "Home",
  template: frame,
  root: [
    node("blog.home-hero", { linkHref: "/about" }, {}, "home-hero"),
    node("blog.section", { rule: true }, {
      content: [
        node("blog.section-heading", { as: "h2" }, {}, "home-latest-heading"),
        node("blog.article-list", { chips: false, columns: "2", mode: "all" }, {}, "home-latest"),
      ],
    }, "home-latest-section"),
    node("blog.section", { rule: true }, {}, "home-newsletter-section"),
    node("blog.demo-note", {}, {}, "home-demo-note"),
  ],
});
const homeMapping = site.mapping({
  name: "Home",
  model: homeContent,
  composition: homePage,
  bindings: [
    ...fill("home-hero", { heading: "heroHeading", lead: "heroLead", linkLabel: "heroLink" }),
    ...fill("home-latest-heading", { eyebrow: "latestEyebrow", heading: "latestHeading" }),
    ...fill("home-demo-note", { text: "note" }),
  ],
});
site.attach(allCards, { nodeId: "home-latest", slotId: "articles" });
site.attach(newsletter, { nodeId: "home-newsletter-section", slotId: "content" }, "home-newsletter");

const articlesPage = site.page({
  name: "Articles",
  template: frame,
  root: [
    node("blog.page-heading", {}, {}, "articles-heading"),
    node("blog.article-list", { chips: true, columns: "3", mode: "all" }, {}, "articles-all"),
  ],
});
const articlesMapping = site.mapping({
  name: "Articles",
  model: articlesContent,
  composition: articlesPage,
  bindings: fill("articles-heading", { eyebrow: "eyebrow", heading: "heading", intro: "intro" }),
});
site.attach(tagRule("filter"), { nodeId: "articles-all", slotId: "filters" });
site.attach(allCards, { nodeId: "articles-all", slotId: "articles" });

const tagPage = site.page({
  name: "Tag page",
  template: frame,
  root: [
    node("blog.page-heading", { eyebrow: "Tag" }, {}, "tag-heading"),
    node("blog.article-list", { chips: false, columns: "2", mode: "all" }, {}, "tag-list"),
  ],
});
const tagPageMapping = site.mapping({
  name: "Tag page",
  model: tags,
  composition: tagPage,
  mode: inOrder,
  bindings: fill("tag-heading", { heading: "name", intro: "intro" }),
});
site.attach(tagCards, { nodeId: "tag-list", slotId: "articles" }, "tag-cards");

const authorsPage = site.page({
  name: "Authors",
  template: frame,
  root: [
    node("blog.page-heading", { eyebrow: "" }, {}, "authors-heading"),
    node("blog.section", { rule: false }, { content: [node("blog.author-grid", {}, {}, "authors-grid")] }, "authors-section"),
  ],
});
const authorsMapping = site.mapping({
  name: "Authors",
  model: authorsContent,
  composition: authorsPage,
  bindings: fill("authors-heading", { heading: "heading", intro: "intro" }),
});
site.attach(authorCards, { nodeId: "authors-grid", slotId: "authors" });

const newsletterPage = site.page({
  name: "Newsletter",
  template: frame,
  root: [
    node("blog.page-heading", {}, {}, "newsletter-heading"),
    node("blog.prose-body", { dropCap: false }, {}, "newsletter-body"),
    holder("newsletter-form"),
    node("blog.demo-note", {}, {}, "newsletter-demo-note"),
  ],
});
const newsletterMapping = site.mapping({
  name: "Newsletter",
  model: newsletterContent,
  composition: newsletterPage,
  bindings: [
    ...fill("newsletter-heading", { eyebrow: "eyebrow", heading: "heading", intro: "intro" }),
    ...fill("newsletter-body", { markdown: "body" }),
    ...fill("newsletter-demo-note", { text: "note" }),
  ],
});
site.attach(newsletter, { nodeId: "newsletter-form", slotId: "content" }, "newsletter-form");

const articlePage = site.page({
  name: "Article page",
  template: frame,
  root: [
    node("blog.article-header", {}, { avatar: [node("blog.avatar", {}, {}, "article-avatar")] }, "article-header"),
    node("blog.prose-body", { dropCap: true }, {}, "article-body"),
    node("blog.tag-list", {}, {}, "article-tags"),
    node("blog.author-card", { variant: "inline" }, {}, "article-author"),
    node("blog.section", { rule: true }, {
      content: [holder("article-related-heading"), node("blog.related-articles", { heading: "", limit: 3 }, {}, "article-related")],
    }, "article-related-section"),
    node("blog.section", { rule: true }, { content: [node("blog.container", { width: "measure" }, {}, "article-discussion")] }, "article-comments-section"),
  ],
});
site.attach(relatedHeading, { nodeId: "article-related-heading", slotId: "content" }, "related-heading");
site.attach(relatedCards, { nodeId: "article-related", slotId: "articles" });
site.attach(discussion, { nodeId: "article-discussion", slotId: "content" }, "article-discussion");

site.attach(tagRule("link"), { nodeId: "article-tags", slotId: "tags" });
site.attach(tagRule("heading"), { nodeId: "article-header", slotId: "eyebrow" });

const authorPicture = (nodeId: string) => (["url", "alt"] as const).map(image => ({
  id: `${nodeId}-${image}`, field: "author", nodeId, prop: image === "url" ? "src" : "alt",
  projection: { kind: "reference-field" as const, fieldId: authors.fieldId("avatar"), image },
}));
const articlePageMapping = site.mapping({
  name: "Article page",
  model: articles,
  composition: articlePage,
  mode: { kind: "collection", sort: byDateDesc },
  bindings: [
    ...fill("article-header", { title: "title", intro: "intro", body: "body" }),
    { field: "author", nodeId: "article-header", prop: "authorName", projection: { kind: "reference-field", fieldId: authors.fieldId("name") } },
    { field: "author", nodeId: "article-header", prop: "authorHref", projection: { kind: "route-link" } },
    { field: "date", nodeId: "article-header", prop: "date", transform: { kind: "date-medium" } },
    ...picture("article-header", "cover"),
    { field: "cover", nodeId: "article-header", prop: "caption", projection: { kind: "asset-text", field: "caption" } },
    ...authorPicture("article-avatar"),
    ...fill("article-body", { markdown: "body" }),
    { field: "author", nodeId: "article-author", prop: "name", projection: { kind: "reference-field", fieldId: authors.fieldId("name") } },
    { field: "author", nodeId: "article-author", prop: "bio", projection: { kind: "reference-field", fieldId: authors.fieldId("bio") } },
    { field: "author", nodeId: "article-author", prop: "href", projection: { kind: "route-link" } },
    ...authorPicture("article-author"),
  ],
});

const authorPage = site.page({
  name: "Author page",
  template: frame,
  root: [
    node("blog.author-card", { variant: "hero" }, {}, "author-hero"),
    node("blog.section", { rule: true }, {
      content: [holder("author-articles-heading"), node("blog.article-list", { chips: false, columns: "2", mode: "all" }, {}, "author-articles")],
    }, "author-articles-section"),
  ],
});
site.attach(essaysHeading, { nodeId: "author-articles-heading", slotId: "content" }, "essays-heading");
site.attach(authorArticleCards, { nodeId: "author-articles", slotId: "articles" });

const authorPageMapping = site.mapping({
  name: "Author page",
  model: authors,
  composition: authorPage,
  mode: { kind: "collection", sort: [{ field: "name", direction: "asc" }] },
  bindings: [...fill("author-hero", { name: "name", bio: "bio" }), ...picture("author-hero", "avatar")],
});

const aboutPage = site.page({
  name: "About page",
  template: frame,
  root: [
    node("blog.page-heading", {}, {}, "about-heading"),
    node("blog.prose-body", { dropCap: false }, {}, "about-body"),
    node("blog.callout", { tone: "soft" }, {}, "about-callout"),
  ],
});
const aboutPageMapping = site.mapping({
  name: "About page",
  model: about,
  composition: aboutPage,
  bindings: [
    ...fill("about-heading", { eyebrow: "eyebrow", heading: "heading", intro: "intro" }),
    ...fill("about-body", { markdown: "body" }),
    ...fill("about-callout", { title: "boxHeading", markdown: "boxText" }),
  ],
});

// ── Sitemap ─────────────────────────────────────────────────────────────────

const articlesRoute: RouteInput = {
  id: "articles", title: "Articles", slug: "articles", mapping: articlesMapping,
  children: [{ id: "article", title: "Article", mapping: articlePageMapping, route: "entry-field", field: "slug", titleField: "title" }],
};
const tagRoute: RouteInput = { id: "tag", title: "Tag", mapping: tagPageMapping, route: "entry-field", field: "slug", titleField: "name" };
const authorsRoute: RouteInput = {
  id: "authors", title: "Authors", slug: "authors", mapping: authorsMapping,
  children: [{ id: "author", title: "Author", mapping: authorPageMapping, route: "entry-field", field: "slug", titleField: "name" }],
};
const aboutRoute: RouteInput = { id: "about", title: "About", slug: "about", mapping: aboutPageMapping };
const newsletterRoute: RouteInput = { id: "newsletter", title: "Newsletter", slug: "newsletter", mapping: newsletterMapping };

// A navigation item names one page, so the tags stay out of it.
site.sitemap({
  name: "Margin Notes sitemap",
  root: { id: "home", title: "Home", mapping: homeMapping, children: [articlesRoute, tagRoute, authorsRoute, aboutRoute, newsletterRoute] },
  navigation: {
    primary: [articlesRoute, aboutRoute].map((route) => ({ route })),
    footer: [aboutRoute, authorsRoute, newsletterRoute].map((route) => ({ route })),
  },
});

export default site;
