// Sample Studio is authored here through the public DSL. Page layout lives in
// the compositions below; every page's copy is Content, bound through Mapping,
// so the source-owned editor can edit it.
// Run `pnpm generate` after editing; the JSON and ready CMS are generated.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { componentPack } from "@zudo-composer/ui/composer-pack";
import { assetAuthoringUrl, defineSite, imageUse, node } from "zudo-composer/authoring";
import type { RouteInput } from "zudo-composer/site-project";

const readContent = (file: string): string => readFileSync(resolve(import.meta.dirname, "content", file), "utf8").trim();

// Asset record ids in this package's committed cms/assets store (`pnpm seed`).
const ASSET_IDS = {
  workbench: "assets-d69f531b-c600-45c5-a6bf-13d40a19b734",
  wall: "assets-23e178e6-6e99-4985-ace6-66b31fc5a2f6",
  question: "assets-2a0d4438-ed77-4f52-8c3b-1a79e0a49af2",
  map: "assets-73126e8e-0797-47b4-b609-d260e231f234",
};

const imageMarkdown = (alt: string, assetKey: keyof typeof ASSET_IDS): string => `![${alt}](${assetAuthoringUrl(ASSET_IDS[assetKey])})`;

const shareImage = (assetKey: keyof typeof ASSET_IDS) => imageUse(ASSET_IDS[assetKey], "", { decorative: true });

const withImageAfterFirstSection = (markdown: string, image: string): string => {
  const [firstSection, ...rest] = markdown.split(/\n\n(?=## )/);
  return [firstSection, image, ...rest].join("\n\n");
};

const site = defineSite({
  id: "sample-studio-site",
  name: "Sample Studio",
  componentPack,
  timestamp: "2026-08-31T00:00:00.000Z",
  compositionOrder: "id",
});

// Global frame and page compositions.

const siteFrame = site.template({
  name: "Site frame",
  root: [
    node("ui.container", {}, {
      content: [
        node("ui.stack", { align: "stretch", direction: "vertical", gap: "xl", justify: "start" }, {
          content: [],
        }, "site-frame-stack"),
      ],
    }, "site-frame-container"),
  ],
  outlet: { id: "main-content", label: "Main content", target: { parentId: "site-frame-stack", slotId: "content" } },
});

const aboutPage = site.page({
  name: "About page",
  template: siteFrame,
  root: [
    node("ui.section-heading", { as: "h1", eyebrow: "Studio note", heading: "Static about heading", intro: "Static about introduction" }, {}, "about-heading"),
    node("ui.prose-md", { markdown: "Static about body" }, {}, "about-body"),
    node("ui.auto-grid", { fill: false, gap: "sm", min: "16rem" }, {
      items: [
        node("ui.card", { padding: "sm", title: "Direction", variant: "muted" }, {
          body: [
            node("ui.prose-p", { children: "We frame the decision before we design anything." }, {}, "about-card-direction-copy"),
          ],
        }, "about-card-direction"),
        node("ui.card", { padding: "sm", title: "Design", variant: "muted" }, {
          body: [
            node("ui.prose-p", { children: "We shape interfaces and words together, in visible drafts." }, {}, "about-card-design-copy"),
          ],
        }, "about-card-design"),
        node("ui.card", { padding: "sm", title: "Delivery", variant: "muted" }, {
          body: [
            node("ui.prose-p", { children: "We build on a fixed rhythm and hand over everything." }, {}, "about-card-delivery-copy"),
          ],
        }, "about-card-delivery"),
      ],
    }, "about-grid"),
    node("ui.callout", { title: "Static about callout title", tone: "muted" }, {
      body: [
        node("ui.prose-p", { children: "Static about callout" }, {}, "about-callout-copy"),
      ],
    }, "about-callout"),
  ],
});

const homePage = site.page({
  name: "Home page",
  template: siteFrame,
  root: [
    node("ui.hero", { actions: [{ href: "/services", label: "See our services", variant: "primary" }, { href: "/journal", label: "Read the journal", variant: "secondary" }], eyebrow: "Sample Studio", heading: "Static home heading", lead: "Static home lead", variant: "primary" }, {}, "home-hero"),
    node("ui.split-layout", { gap: "lg", ratio: "40/60" }, {
      left: [
        node("ui.prose-md", { markdown: imageMarkdown("A bright studio worktable with paper sketches, a closed laptop and a pot of pencils", "workbench") }, {}, "home-studio-image"),
      ],
      right: [
        node("ui.stack", { align: "start", direction: "vertical", gap: "sm", justify: "start" }, {
          content: [
            node("ui.prose-p", { children: "Static home introduction" }, {}, "home-intro"),
            node("ui.prose-p", { children: "Static home method" }, {}, "home-method"),
            node("ui.cta-button", { arrow: true, children: "How we work", href: "/about", variant: "secondary" }, {}, "home-cta"),
          ],
        }, "home-copy-stack"),
      ],
    }, "home-split"),
    node("ui.section-heading", { as: "h2", eyebrow: "Recent notes", heading: "Static journal teaser heading", intro: "Static journal teaser introduction" }, {}, "home-journal-heading"),
    node("ui.auto-grid", { fill: false, gap: "md", min: "18rem" }, {
      items: [
        node("ui.card", { padding: "md", title: "Start with the question", variant: "accent" }, {
          body: [
            node("ui.prose-p", { children: "Before choosing a format or feature, name the question the work must answer." }, {}, "home-journal-card-question-copy"),
            node("ui.cta-button", { arrow: true, children: "Read about questions", href: "/journal/start-with-the-question", variant: "secondary" }, {}, "home-journal-card-question-link"),
          ],
        }, "home-journal-card-question"),
        node("ui.card", { padding: "md", title: "Map the moving parts", variant: "default" }, {
          body: [
            node("ui.prose-p", { children: "A lightweight map can reveal where timing, ownership, and information need attention." }, {}, "home-journal-card-parts-copy"),
            node("ui.cta-button", { arrow: true, children: "Read about mapping", href: "/journal/map-the-moving-parts", variant: "secondary" }, {}, "home-journal-card-parts-link"),
          ],
        }, "home-journal-card-parts"),
        node("ui.card", { padding: "md", title: "Review in small loops", variant: "default" }, {
          body: [
            node("ui.prose-p", { children: "Small reviews turn abstract agreement into specific, timely feedback." }, {}, "home-journal-card-loops-copy"),
            node("ui.cta-button", { arrow: true, children: "Read about reviews", href: "/journal/review-in-small-loops", variant: "secondary" }, {}, "home-journal-card-loops-link"),
          ],
        }, "home-journal-card-loops"),
      ],
    }, "home-journal-grid"),
    node("ui.callout", { title: "Static home callout title", tone: "muted" }, {
      body: [
        node("ui.prose-p", { children: "Static home callout" }, {}, "home-callout-copy"),
        node("ui.cta-button", { arrow: false, children: "Start a conversation", href: "/about", variant: "secondary" }, {}, "home-callout-link"),
      ],
    }, "home-callout"),
  ],
});

const journalEntryPage = site.page({
  name: "Journal entry page",
  template: siteFrame,
  root: [
    node("ui.section-heading", { as: "h1", eyebrow: "Studio journal", heading: "Static journal heading", intro: "Static journal introduction" }, {}, "journal-entry-heading"),
    node("ui.prose-p", { children: "Static publication date" }, {}, "journal-entry-date"),
    node("ui.prose-md", { markdown: "Static journal body" }, {}, "journal-entry-body"),
    node("ui.callout", { title: "More notes", tone: "muted" }, {
      body: [
        node("ui.cta-button", { arrow: false, children: "Back to the journal", href: "/journal", variant: "secondary" }, {}, "journal-entry-callout-link"),
      ],
    }, "journal-entry-callout"),
  ],
});

const journalIndexPage = site.page({
  name: "Journal index page",
  template: siteFrame,
  root: [
    node("ui.section-heading", { as: "h1", eyebrow: "Journal", heading: "Working notes", intro: "Short essays on how we frame, map and review work, each drawn from a real kind of project." }, {}, "journal-index-heading"),
    node("ui.auto-grid", { fill: false, gap: "md", min: "18rem" }, {
      items: [
        node("ui.card", { padding: "md", title: "Start with the question", variant: "default" }, {
          body: [
            node("ui.prose-p", { children: "Published on 5 August 2026. Before choosing a format or feature, name the question the work must answer." }, {}, "journal-index-card-question-copy"),
            node("ui.cta-button", { arrow: true, children: "Read Start with the question", href: "/journal/start-with-the-question", variant: "secondary" }, {}, "journal-index-card-question-link"),
          ],
        }, "journal-index-card-question"),
        node("ui.card", { padding: "md", title: "Map the moving parts", variant: "accent" }, {
          body: [
            node("ui.prose-p", { children: "Published on 12 August 2026. A lightweight map can reveal where timing, ownership, and information need attention." }, {}, "journal-index-card-parts-copy"),
            node("ui.cta-button", { arrow: true, children: "Read Map the moving parts", href: "/journal/map-the-moving-parts", variant: "secondary" }, {}, "journal-index-card-parts-link"),
          ],
        }, "journal-index-card-parts"),
        node("ui.card", { padding: "md", title: "Review in small loops", variant: "muted" }, {
          body: [
            node("ui.prose-p", { children: "Published on 19 August 2026. Small reviews turn abstract agreement into specific, timely feedback." }, {}, "journal-index-card-loops-copy"),
            node("ui.cta-button", { arrow: true, children: "Read Review in small loops", href: "/journal/review-in-small-loops", variant: "secondary" }, {}, "journal-index-card-loops-link"),
          ],
        }, "journal-index-card-loops"),
      ],
    }, "journal-index-grid"),
    node("ui.callout", { title: "Get the notes", tone: "muted" }, {
      body: [
        node("ui.prose-p", { children: "We publish one note every few weeks and share it with clients in our monthly project letter." }, {}, "journal-index-callout-copy"),
      ],
    }, "journal-index-callout"),
  ],
});

const servicesPage = site.page({
  name: "Services page",
  template: siteFrame,
  root: [
    node("ui.section-heading", { as: "h1", eyebrow: "Services", heading: "Static services heading", intro: "Static services introduction" }, {}, "services-heading"),
    node("ui.split-layout", { gap: "lg", ratio: "60/40" }, {
      left: [
        node("ui.stack", { align: "start", direction: "vertical", gap: "md", justify: "start" }, {
          content: [
            // studio-review.webp is reserved for this spot (see docs/demo-sites/sample.md)
            // but out of scope; ui.placeholder-box keeps it a real demonstrated component.
            node("ui.placeholder-box", { aspect: "16/9", label: "Interface review sketches", size: "lg" }, {}, "services-lead-placeholder"),
            node("ui.prose-md", { markdown: "Static services engagement" }, {}, "services-engagement"),
          ],
        }, "services-engagement-stack"),
      ],
      right: [
        node("ui.stack", { align: "start", direction: "vertical", gap: "md", justify: "start" }, {
          content: [
            node("ui.prose-p", { children: "Static team fact" }, {}, "services-fact-team"),
            node("ui.prose-p", { children: "Static length fact" }, {}, "services-fact-length"),
            node("ui.prose-p", { children: "Static billing fact" }, {}, "services-fact-billing"),
          ],
        }, "services-facts"),
      ],
    }, "services-split"),
    node("ui.auto-grid", { fill: true, gap: "split", min: "16rem" }, {
      items: [
        node("ui.card", { padding: "lg", title: "Direction", variant: "accent" }, {
          body: [
            node("ui.prose-p", { children: "A two-week framing sprint that ends in a written brief your team can act on." }, {}, "services-card-direction-copy"),
            node("ui.prose-p", { children: "Starts from two weeks, one fixed fee." }, {}, "services-card-direction-price"),
            node("ui.cta-button", { arrow: true, children: "Ask about Direction", href: "/about", variant: "secondary" }, {}, "services-card-direction-link"),
          ],
        }, "services-card-direction"),
        node("ui.card", { padding: "md", title: "Design", variant: "default" }, {
          body: [
            node("ui.prose-p", { children: "Interface and content design in weekly visible cycles, reviewed with the people who will use it." }, {}, "services-card-design-copy"),
            node("ui.prose-p", { children: "Starts from four weekly cycles." }, {}, "services-card-design-price"),
            node("ui.cta-button", { arrow: true, children: "Ask about Design", href: "/about", variant: "secondary" }, {}, "services-card-design-link"),
          ],
        }, "services-card-design"),
        node("ui.card", { padding: "md", title: "Delivery", variant: "muted" }, {
          body: [
            node("ui.prose-p", { children: "Build, handoff and review points on a fixed rhythm, so your team can maintain the result." }, {}, "services-card-delivery-copy"),
            node("ui.prose-p", { children: "Starts from six weekly cycles." }, {}, "services-card-delivery-price"),
            node("ui.cta-button", { arrow: true, children: "Ask about Delivery", href: "/about", variant: "secondary" }, {}, "services-card-delivery-link"),
          ],
        }, "services-card-delivery"),
      ],
    }, "services-grid"),
    node("ui.callout", { title: "A flexible starting point", tone: "note" }, {
      body: [
        node("ui.prose-p", { children: "Static services callout" }, {}, "services-callout-copy"),
      ],
    }, "services-callout"),
  ],
});

// Models, entries and mapping field references use explicit persisted field IDs.

const aboutContent = site.model({
  name: "About content",
  kind: "single",
  fields: [
    { id: "about-heading-field", key: "heading", kind: "text", label: "Heading" },
    { id: "about-intro-field", key: "intro", kind: "long-text", label: "Introduction" },
    { id: "about-markdown-field", key: "markdown", kind: "markdown", label: "Body" },
    { id: "about-callout-title-field", key: "calloutTitle", kind: "text", label: "Callout title" },
    { id: "about-callout-field", key: "callout", kind: "long-text", label: "Callout" },
  ],
});

const homeContent = site.model({
  name: "Home content",
  kind: "single",
  fields: [
    { id: "home-heading-field", key: "heading", kind: "text", label: "Heading" },
    { id: "home-lead-field", key: "lead", kind: "long-text", label: "Lead" },
    { id: "home-intro-field", key: "intro", kind: "long-text", label: "Introduction" },
    { id: "home-method-field", key: "method", kind: "long-text", label: "How we work" },
    { id: "home-journal-heading-field", key: "journalHeading", kind: "text", label: "Journal heading" },
    { id: "home-journal-intro-field", key: "journalIntro", kind: "long-text", label: "Journal introduction" },
    { id: "home-callout-title-field", key: "calloutTitle", kind: "text", label: "Callout title" },
    { id: "home-callout-field", key: "callout", kind: "long-text", label: "Callout" },
  ],
});

const journalArticles = site.model({
  name: "Journal articles",
  kind: "collection",
  fields: [
    { id: "article-heading-field", key: "heading", kind: "text", label: "Heading" },
    { id: "article-intro-field", key: "intro", kind: "long-text", label: "Introduction" },
    { id: "article-date-field", key: "publishedOn", kind: "date", label: "Published on" },
    { id: "article-body-field", key: "body", kind: "markdown", label: "Body" },
    { id: "article-slug-field", key: "slug", kind: "slug", label: "Slug" },
    { id: "article-keywords-field", key: "keywords", kind: "text", label: "Keywords", required: false },
    { id: "article-social-title-field", key: "socialTitle", kind: "text", label: "Social title", required: false },
    { id: "article-social-description-field", key: "socialDescription", kind: "long-text", label: "Social description", required: false },
    { id: "article-social-image-field", key: "socialImage", kind: "asset-use", use: "image", label: "Social image", required: false },
  ],
});

// What a page without its own content type says in search results and shared
// links. `page-metadata.ts` ties these fields to the pages.
const pageCopy = site.model({
  name: "Page copy",
  kind: "collection",
  fields: [
    { id: "page-title-field", key: "title", kind: "text", label: "Page title" },
    { id: "page-description-field", key: "description", kind: "long-text", label: "Description", required: false },
    { id: "page-keywords-field", key: "keywords", kind: "text", label: "Keywords", required: false },
    { id: "page-social-title-field", key: "socialTitle", kind: "text", label: "Social title", required: false },
    { id: "page-social-description-field", key: "socialDescription", kind: "long-text", label: "Social description", required: false },
    { id: "page-social-image-field", key: "socialImage", kind: "asset-use", use: "image", label: "Social image", required: false },
  ],
});

const servicesContent = site.model({
  name: "Services content",
  kind: "single",
  fields: [
    { id: "services-heading-field", key: "heading", kind: "text", label: "Heading" },
    { id: "services-intro-field", key: "intro", kind: "long-text", label: "Introduction" },
    { id: "services-engagement-field", key: "engagement", kind: "markdown", label: "How an engagement runs" },
    { id: "services-team-field", key: "team", kind: "long-text", label: "Team" },
    { id: "services-length-field", key: "length", kind: "long-text", label: "Engagement length" },
    { id: "services-billing-field", key: "billing", kind: "long-text", label: "Billing" },
    { id: "services-callout-field", key: "callout", kind: "long-text", label: "Callout" },
  ],
});

site.entry(aboutContent, {
  id: "about-entry",
  values: {
    heading: "A studio built around useful clarity",
    intro: "Sample Studio helps small teams make steady progress when the shape of the work is still emerging.",
    markdown: withImageAfterFirstSection(readContent("about.md"), imageMarkdown("A white wall covered in index cards connected by pencil lines", "wall")),
    calloutTitle: "Office hours",
    callout: "We keep Thursday afternoons open for short calls with teams who are not yet sure what they need.",
  },
});

site.entry(journalArticles, {
  id: "article-first-question",
  values: {
    body: withImageAfterFirstSection(readContent("journal/start-with-the-question.md"), imageMarkdown("A sheet of paper with a single handwritten question mark on a pale desk", "question")),
    publishedOn: "2026-08-05",
    heading: "Start with the question",
    intro: "Before choosing a format or feature, name the question the work must answer.",
    slug: "start-with-the-question",
    keywords: "project briefs, questions, planning",
    socialImage: shareImage("question"),
  },
});

// journal-map.webp illustrates both the article it was drawn for and the
// closely related "Review in small loops", which has no dedicated image.
const mapImage = imageMarkdown("A hand-drawn diagram of boxes and arrows with a few boxes circled", "map");

site.entry(journalArticles, {
  id: "article-moving-parts",
  values: {
    body: withImageAfterFirstSection(readContent("journal/map-the-moving-parts.md"), mapImage),
    publishedOn: "2026-08-12",
    heading: "Map the moving parts",
    intro: "A lightweight map can reveal where timing, ownership, and information need attention.",
    slug: "map-the-moving-parts",
    keywords: "mapping, ownership, planning",
    socialImage: shareImage("map"),
  },
});

site.entry(journalArticles, {
  id: "article-small-loops",
  values: {
    body: withImageAfterFirstSection(readContent("journal/review-in-small-loops.md"), mapImage),
    publishedOn: "2026-08-19",
    heading: "Review in small loops",
    intro: "Small reviews turn abstract agreement into specific, timely feedback.",
    slug: "review-in-small-loops",
    keywords: "design reviews, feedback, drafts",
  },
});

site.entry(homeContent, {
  id: "home-entry",
  values: {
    heading: "Clear ideas, carefully shaped",
    lead: "We are a four-person studio that helps small teams shape websites, tools and content. We work in short, visible cycles so every decision is easy to follow.",
    intro: "We turn open questions into useful systems. Most of our work is for teams of five to fifty people who need a clear next step.",
    method: "Every project runs in weekly cycles with something concrete to review. You see drafts early, and nothing ships without a shared decision.",
    journalHeading: "From the journal",
    journalIntro: "Short essays on the habits that keep our projects calm.",
    calloutTitle: "Working with us",
    callout: "Most engagements begin with a one-hour call about the decision you are facing.",
  },
});

site.entry(servicesContent, {
  id: "services-entry",
  values: {
    heading: "Ways to work together",
    intro: "Three fixed-shape offers, from a two-week framing sprint to a steady delivery rhythm.",
    engagement: readContent("services-engagement.md"),
    team: "Four people: a strategist, a designer, a writer and a developer.",
    length: "Most engagements last between two and twelve weeks.",
    billing: "We bill a fixed fee per cycle, agreed before each cycle starts.",
    callout: "Not sure which offer fits? Start with a single Direction sprint. It stands on its own, and nothing after it is assumed.",
  },
});

site.entry(pageCopy, {
  id: "page-home",
  values: {
    title: "Sample Studio: clear ideas, carefully shaped",
    description: "A four-person studio that helps small teams shape websites, tools and content in short, visible cycles.",
    keywords: "design studio, websites, content design, small teams",
  },
});

site.entry(pageCopy, {
  id: "page-about",
  values: {
    title: "About the studio",
    description: "Who we are, how we work, and when to call us if you are not yet sure what you need.",
    keywords: "design studio, team, office hours",
    socialImage: shareImage("wall"),
  },
});

site.entry(pageCopy, {
  id: "page-services",
  values: {
    title: "Services",
    description: "A two-week framing sprint, weekly design cycles or a steady delivery rhythm, each for a fixed fee per cycle.",
    keywords: "framing sprint, interface design, delivery",
    socialTitle: "Three ways to work with Sample Studio",
    socialDescription: "Direction, Design and Delivery: three offers with a fixed shape and a fixed fee.",
  },
});

site.entry(pageCopy, {
  id: "page-journal",
  values: {
    title: "Journal",
    description: "Short essays on how we frame, map and review work, each drawn from a real kind of project.",
    keywords: "essays, process, design reviews",
  },
});

const aboutPageMapping = site.mapping({
  id: "about-page-mapping",
  name: "About page mapping",
  model: aboutContent,
  composition: aboutPage,
  bindings: [
    { id: "about-heading-binding", field: "heading", nodeId: "about-heading", prop: "heading" },
    { id: "about-intro-binding", field: "intro", nodeId: "about-heading", prop: "intro", transform: { kind: "truncate-160" } },
    { id: "about-body-binding", field: "markdown", nodeId: "about-body", prop: "markdown" },
    { id: "about-callout-title-binding", field: "calloutTitle", nodeId: "about-callout", prop: "title" },
    { id: "about-callout-binding", field: "callout", nodeId: "about-callout-copy", prop: "children" },
  ],
});

const homePageMapping = site.mapping({
  id: "home-page-mapping",
  name: "Home page mapping",
  model: homeContent,
  composition: homePage,
  bindings: [
    { id: "home-heading-binding", field: "heading", nodeId: "home-hero", prop: "heading" },
    { id: "home-lead-binding", field: "lead", nodeId: "home-hero", prop: "lead" },
    { id: "home-intro-binding", field: "intro", nodeId: "home-intro", prop: "children" },
    { id: "home-method-binding", field: "method", nodeId: "home-method", prop: "children" },
    { id: "home-journal-heading-binding", field: "journalHeading", nodeId: "home-journal-heading", prop: "heading" },
    { id: "home-journal-intro-binding", field: "journalIntro", nodeId: "home-journal-heading", prop: "intro" },
    { id: "home-callout-title-binding", field: "calloutTitle", nodeId: "home-callout", prop: "title" },
    { id: "home-callout-binding", field: "callout", nodeId: "home-callout-copy", prop: "children" },
  ],
});

const journalEntryMapping = site.mapping({
  id: "journal-entry-mapping",
  name: "Journal entry mapping",
  model: journalArticles,
  composition: journalEntryPage,
  mode: { kind: "collection", sort: [{ field: "publishedOn", direction: "desc" }] },
  bindings: [
    { id: "article-heading-binding", field: "heading", nodeId: "journal-entry-heading", prop: "heading" },
    { id: "article-intro-binding", field: "intro", nodeId: "journal-entry-heading", prop: "intro", transform: { kind: "truncate-160" } },
    { id: "article-date-binding", field: "publishedOn", nodeId: "journal-entry-date", prop: "children", transform: { kind: "date-medium" } },
    { id: "article-body-binding", field: "body", nodeId: "journal-entry-body", prop: "markdown" },
  ],
});

const servicesPageMapping = site.mapping({
  id: "services-page-mapping",
  name: "Services page mapping",
  model: servicesContent,
  composition: servicesPage,
  bindings: [
    { id: "services-heading-binding", field: "heading", nodeId: "services-heading", prop: "heading" },
    { id: "services-intro-binding", field: "intro", nodeId: "services-heading", prop: "intro" },
    { id: "services-engagement-binding", field: "engagement", nodeId: "services-engagement", prop: "markdown" },
    { id: "services-team-binding", field: "team", nodeId: "services-fact-team", prop: "children" },
    { id: "services-length-binding", field: "length", nodeId: "services-fact-length", prop: "children" },
    { id: "services-billing-binding", field: "billing", nodeId: "services-fact-billing", prop: "children" },
    { id: "services-callout-binding", field: "callout", nodeId: "services-callout-copy", prop: "children" },
  ],
});

// Five authored sitemap rows expand to seven delivery routes.

const aboutNode: RouteInput = { id: "about-node", title: "About", slug: "about", mapping: aboutPageMapping, route: "single" };

const servicesNode: RouteInput = { id: "services-node", title: "Services", slug: "services", mapping: servicesPageMapping, route: "single" };

const journalEntryNode: RouteInput = { id: "journal-entry-node", title: "Journal entry", mapping: journalEntryMapping, route: "entry-field", field: "slug", titleField: "heading" };

const journalNode: RouteInput = { id: "journal-node", title: "Journal", slug: "journal", page: journalIndexPage, children: [journalEntryNode] };

const homeNode: RouteInput = { id: "home-node", title: "Home", mapping: homePageMapping, route: "single", children: [aboutNode, servicesNode, journalNode] };

const navigation = [homeNode, aboutNode, servicesNode, journalNode].map((route) => ({ route }));
site.sitemap({
  name: "Sample Studio sitemap",
  root: homeNode,
  navigation: { primary: navigation, footer: navigation },
});

export default site;
