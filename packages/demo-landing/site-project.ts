// The authored Orrery site (docs/demo-sites/landing.md). `zudo-composer generate` turns
// this into `site-project.json`; `zudo-composer generate --check` reports when
// the committed output disagrees. The pages are built here, and their words and
// pictures are Content, so that an author can change all of them.
import { defineSite, imageUse, node } from "zudo-composer/authoring";
import type { BindingInput, FieldInput, JsonObject, NodeInput, SiteProject } from "zudo-composer/site-project";
import { componentPack } from "./components/pack";

const site = defineSite({ id: "demo-landing", name: "Orrery", componentPack }) satisfies { toSiteProject(): SiteProject };

// Asset record ids in this package's committed cms/assets store (`pnpm seed`).
const ASSET_IDS = {
  heroApp: "assets-465686d0-7f71-43d2-ae46-d8e56a175a30",
  workflow: "assets-c0782606-10cc-42f1-a223-ff461548f313",
  team: "assets-55d857f5-fce8-4c86-827e-1de0a811a209",
  mara: "assets-dc0233ae-9bc8-4a34-b641-e29785e46143",
  jonah: "assets-97c31942-4c4e-4da3-a8d0-c7b0777b29fb",
  priya: "assets-ecb0692c-6286-4cd7-814b-f78f201357c4",
};
const WORKFLOW = imageUse(ASSET_IDS.workflow, "Three overlapping cards for day, week and month views connected by arrows");

const section = (content: NodeInput[], anchor = "", id?: string) => node("land.section", { anchor, band: false }, { content }, id);
const heading = (id: string, props: JsonObject = {}) => node("land.section-heading", { eyebrow: "", intro: "", as: "h2", align: "center", ...props }, {}, id);
/** Holds one shared block where a page or the frame has no slot of its own for it. */
const holder = (id: string) => node("land.stack", { gap: "md", align: "start" }, {}, id);

/** Fills the props of one node, each from the field named for it. */
const fill = (nodeId: string, props: Record<string, string>): BindingInput[] => Object.entries(props).map(([prop, field]) => ({ field, nodeId, prop }));
const picture = (nodeId: string, field: string): BindingInput[] => [
  { field, nodeId, prop: "src", projection: { kind: "asset-url" } },
  { field, nodeId, prop: "alt", projection: { kind: "asset-text", field: "alt" } },
];

// Global frame

const frame = site.template({
  name: "Site frame",
  root: [
    node("land.header", { brand: "Orrery", brandHref: "/" }, {}, "frame-header"),
    node("land.container", { width: "page" }, {}, "frame-main"),
    holder("frame-footer"),
  ],
  outlet: { target: { parentId: "frame-main", slotId: "content" } },
});

// Content models

const text = (key: string, label?: string): FieldInput => ({ key, kind: "text", ...(label ? { label } : {}) });
const long = (key: string, label?: string): FieldInput => ({ key, kind: "long-text", ...(label ? { label } : {}) });
const image = (key: string, required = true): FieldInput => ({ key, kind: "asset-use", use: "image", required });
const order: FieldInput = { key: "order", kind: "number" };

// What each page says in search results and shared links.
// `page-metadata.ts` ties these fields to the pages.
const sharingFields: FieldInput[] = [
  { key: "description", kind: "long-text", required: false },
  { key: "keywords", kind: "text", required: false },
  { key: "socialTitle", kind: "text", required: false },
  { key: "socialDescription", kind: "long-text", required: false },
  image("socialImage", false),
];

const pageCopy = site.model({
  name: "Page copy",
  kind: "collection",
  description: "The search and sharing text of each page.",
  fields: [text("title", "Page title"), ...sharingFields],
});

const PAGE_COPY: { id: string; title: string; description: string; keywords: string; socialTitle?: string; image?: keyof typeof ASSET_IDS }[] = [
  {
    id: "page-home", title: "Orrery: every moving part of your week, in one view",
    description: "Team scheduling that puts meetings, focus time and deadlines on one calendar, so planning the week takes minutes.",
    keywords: "team calendar, scheduling, weekly planning, focus time",
  },
  {
    id: "page-features", title: "Features",
    description: "One zoomable timeline, team overlays, protected focus time and quiet reminders: six things nobody on your team has to do by hand.",
    keywords: "team calendar, focus time, workload view", image: "workflow",
  },
  {
    id: "page-pricing", title: "Pricing",
    description: "Solo is free. Studio and Org add a shared calendar, and every plan includes the full set of views.",
    keywords: "pricing, plans, team calendar", socialTitle: "Orrery plans: free for one, fair for a team",
  },
  {
    id: "page-about", title: "About the team",
    description: "Eleven people in Lisbon, Toronto and remote, building one calendar for the people who make everyone else's calendar work.",
    keywords: "team, company, contact", image: "team",
  },
];

for (const { id, image, ...copy } of PAGE_COPY) {
  site.entry(pageCopy, { id, values: { ...copy, ...(image ? { socialImage: imageUse(ASSET_IDS[image], "", { decorative: true }) } : {}) } });
}

// A list of one: a page that already takes its own words from another type can
// still show it in a slot, which a `single` type cannot fill.
const siteCopy = site.model({
  name: "Site copy",
  kind: "collection",
  description: "The words that several pages share. It holds one entry.",
  fields: [
    text("headerButton"),
    text("callHeading", "Call to action heading"), text("callLead", "Call to action lead"), text("callButton", "Call to action button"),
    text("yearlyNote", "Yearly billing note"),
    text("smallPrint"), text("creditLabel", "Credit link"),
  ],
});
site.entry(siteCopy, {
  id: "site-copy",
  values: {
    headerButton: "Start free",
    callHeading: "Plan next week in ten minutes",
    callLead: "Free for one person, forever. No card needed.",
    callButton: "Start free",
    yearlyNote: "Save 20% when billed yearly",
    smallPrint: "© 2026 Orrery. A fictional product for a demo site.",
    creditLabel: "Built with zudo-composer",
  },
});

const navigationLinks = site.model({
  name: "Navigation links",
  kind: "collection",
  description: "The links in the header and the footer of every page.",
  fields: [text("label"), text("href", "Address"), { key: "inHeader", kind: "boolean" }, { key: "inFooter", kind: "boolean" }, order],
});
const NAVIGATION: [label: string, href: string, inHeader: boolean][] = [
  ["Features", "/features", true], ["Pricing", "/pricing", true], ["About", "/about", true],
  ["Privacy", "/privacy", false], ["Terms", "/terms", false],
];
NAVIGATION.forEach(([label, href, inHeader], index) => site.entry(navigationLinks, {
  id: `navigation-${label.toLowerCase()}`, values: { label, href, inHeader, inFooter: true, order: index + 1 },
}));

const homeContent = site.model({
  name: "Home content",
  kind: "single",
  description: "The words and pictures of the home page that no list holds.",
  fields: [
    text("heroEyebrow"), text("heroHeading"), text("heroEmphasis", "Hero emphasised words"), long("heroLead"),
    text("heroMainButton"), text("heroSecondButton"), image("heroImage"),
    text("logosCaption"),
    text("viewsEyebrow"), text("viewsHeading"), long("viewsIntro"),
    text("setupEyebrow"), text("setupHeading"), long("setupIntro"),
    image("workflowImage"),
    text("pricingEyebrow"), text("pricingHeading"), long("pricingIntro"),
    ...[1, 2, 3].flatMap((at) => [text(`stat${at}Value`), text(`stat${at}Label`)]),
    text("customersEyebrow"), text("customersHeading"),
    text("questionsEyebrow"), text("questionsHeading"),
    text("signupHeading"), text("signupLead"), text("signupButton"), text("signupDoneHeading"), long("signupDoneText"),
  ],
});
site.entry(homeContent, {
  id: "home-content",
  values: {
    heroEyebrow: "Team scheduling",
    heroHeading: "Every moving part of your week, in one view",
    heroEmphasis: "one view",
    heroLead: "Orrery puts your team's meetings, focus time and deadlines on one calendar, so planning the week takes minutes instead of a meeting about meetings.",
    heroMainButton: "Start free",
    heroSecondButton: "See pricing",
    heroImage: imageUse(ASSET_IDS.heroApp, "Stylised calendar app window with a week grid and one highlighted block"),
    logosCaption: "Teams planning with Orrery",
    viewsEyebrow: "Views",
    viewsHeading: "Three views, one calendar",
    viewsIntro: "Zoom from today's agenda to the quarter without switching tools or losing your place.",
    setupEyebrow: "Setup",
    setupHeading: "How it works",
    setupIntro: "Most teams are planning their first week within fifteen minutes.",
    workflowImage: WORKFLOW,
    pricingEyebrow: "Pricing",
    pricingHeading: "Simple pricing",
    pricingIntro: "Start free on your own. Bring your team when the week gets crowded.",
    stat1Value: "4 hrs", stat1Label: "saved per person each week",
    stat2Value: "12,000", stat2Label: "teams planning every Monday",
    stat3Value: "98%", stat3Label: "of meetings start on time",
    customersEyebrow: "Customers",
    customersHeading: "What teams say",
    questionsEyebrow: "FAQ",
    questionsHeading: "Questions",
    signupHeading: "Start free",
    signupLead: "Tell us where to send your invite. Solo is free; you can add your team later.",
    signupButton: "Create my calendar",
    signupDoneHeading: "Check your inbox",
    signupDoneText: "Check your inbox — in this demo, nothing was sent.",
  },
});

const featureCards = site.model({
  name: "Feature cards",
  kind: "collection",
  description: "The cards that present the features, on the home page and on the features page.",
  fields: [
    text("title"), long("body"),
    { key: "icon", kind: "choice", options: ["calendar", "people", "clock", "bell", "layers", "lock"].map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) })) },
    { key: "highlighted", kind: "boolean", label: "Highlighted icon" },
    { key: "page", kind: "choice", options: [{ value: "home", label: "Home" }, { value: "features", label: "Features" }] },
    order,
  ],
});
const FEATURE_CARDS: [id: string, page: string, icon: string, title: string, body: string][] = [
  ["feature-home-views", "home", "calendar", "Day, week and month", "One timeline that zooms. Drag a block from the week view into next month and everyone sees it move."],
  ["feature-home-people", "home", "people", "Everyone at a glance", "Stack your team's calendars side by side and spot the one hour on Thursday when all six of you are free."],
  ["feature-home-focus", "home", "clock", "Focus time that holds", "Protected blocks turn busy for everyone else, so deep work stops losing to the next invite."],
  ["feature-timeline", "features", "calendar", "One zoomable timeline", "Day, week and month are the same surface. Zoom out to see the quarter; zoom in to move a single meeting."],
  ["feature-overlay", "features", "people", "Team overlay", "Layer any set of calendars and see shared free time highlighted, across time zones."],
  ["feature-focus", "features", "clock", "Protected focus", "Focus blocks show as busy to others and move out of the way when a real deadline needs the hour."],
  ["feature-reminders", "features", "bell", "Quiet reminders", "One summary before the day starts instead of a notification for every event."],
  ["feature-workload", "features", "layers", "Workload view", "Hours booked per person, per week. Spot the overloaded before the Friday crunch."],
  ["feature-privacy", "features", "lock", "Private by default", "Colleagues see busy, not details, unless you share them. Org adds SSO and an audit log."],
];
FEATURE_CARDS.forEach(([id, page, icon, title, body], index) => site.entry(featureCards, {
  id, values: { title, body, icon, highlighted: icon === "calendar", page, order: index + 1 },
}));

const steps = site.model({
  name: "Steps",
  kind: "collection",
  description: "The numbered steps under \"How it works\".",
  fields: [text("title"), long("body"), { ...order, label: "Number" }],
});
const STEPS: [id: string, title: string, body: string][] = [
  ["step-connect", "Connect your calendars", "Sign in with Google or Microsoft. Orrery reads your existing events; nothing is copied or moved."],
  ["step-mark", "Mark what matters", "Set focus hours, working days and the meetings that repeat. Orrery learns the shape of your week."],
  ["step-plan", "Plan on Monday, done by 9:15", "Open the week view together, move a few blocks, and every calendar underneath updates at once."],
];
STEPS.forEach(([id, title, body], index) => site.entry(steps, { id, values: { title, body, order: index + 1 } }));

const featuresContent = site.model({
  name: "Features content",
  kind: "single",
  fields: [
    text("eyebrow"), text("heading"), long("intro"),
    image("viewsImage"), text("viewsEyebrow"), text("viewsHeading"), { key: "viewsBody", kind: "markdown" },
  ],
});
site.entry(featuresContent, {
  id: "features-content",
  values: {
    eyebrow: "Product",
    heading: "Features",
    intro: "Six things Orrery does so that nobody on your team has to do them by hand.",
    viewsImage: WORKFLOW,
    viewsEyebrow: "Views",
    viewsHeading: "Move a block once, everywhere",
    viewsBody: "Every view reads from the same week. Drag a planning session from Tuesday to Thursday in the week view and it moves in the month view, on your colleague's overlay and in the calendar app on their phone.\n\nNo copies, no duplicate invites, no \"which version is right?\"",
  },
});

const pricingContent = site.model({
  name: "Pricing content",
  kind: "single",
  fields: [text("eyebrow"), text("heading"), long("intro"), { key: "note", kind: "markdown" }, text("questionsEyebrow"), text("questionsHeading")],
});
site.entry(pricingContent, {
  id: "pricing-content",
  values: {
    eyebrow: "Plans",
    heading: "Pricing",
    intro: "Every plan includes the full calendar. You pay for sharing it.",
    note: "All plans include **unlimited events**, two-way sync and export to iCal at any time. Prices are per person per month in US dollars, before tax. Need more than 250 seats? [Talk to us](/about).",
    questionsEyebrow: "Billing",
    questionsHeading: "Billing questions",
  },
});

const TIER_FEATURE_SLOTS = 6;
const tiers = site.model({
  name: "Tiers",
  kind: "collection",
  description: "Pricing tiers. `features` is the real list; feature1…6 are its flattened copy for the tier component.",
  fields: [
    { key: "name", kind: "text" },
    { key: "slug", kind: "slug" },
    { key: "tagline", kind: "text" },
    { key: "priceMonthly", kind: "number", label: "Price per month" },
    { key: "priceYearly", kind: "number", label: "Price per month, billed yearly" },
    { key: "currency", kind: "text" },
    { key: "features", kind: "list", item: { kind: "text" } },
    ...Array.from({ length: TIER_FEATURE_SLOTS }, (_, index) => ({ key: `feature${index + 1}`, kind: "text" as const, required: false })),
    { key: "ctaLabel", kind: "text", label: "Button label" },
    { key: "ctaHref", kind: "text", label: "Button link" },
    { key: "popular", kind: "boolean" },
    { key: "order", kind: "number" },
  ],
});

// README § Lists: a list reaches a component only as fixed scalar fields.
function tierFeatures(features: string[]): JsonObject {
  if (features.length > TIER_FEATURE_SLOTS) throw new Error(`A tier lists at most ${TIER_FEATURE_SLOTS} features.`);
  const flat: JsonObject = { features };
  for (let index = 0; index < TIER_FEATURE_SLOTS; index++) flat[`feature${index + 1}`] = features[index] ?? "";
  return flat;
}

site.entry(tiers, {
  id: "tier-solo",
  values: {
    name: "Solo", slug: "solo", tagline: "For one person planning their own week.",
    priceMonthly: 0, priceYearly: 0, currency: "USD",
    ...tierFeatures([
      "Day, week and month views",
      "Sync two calendars",
      "Focus blocks you set once",
      "Weekly plan email on Sunday",
    ]),
    ctaLabel: "Start free", ctaHref: "/#signup", popular: false, order: 1,
  },
});
site.entry(tiers, {
  id: "tier-studio",
  values: {
    name: "Studio", slug: "studio", tagline: "For teams up to 25 who plan the week together.",
    priceMonthly: 12, priceYearly: 10, currency: "USD",
    ...tierFeatures([
      "Everything in Solo",
      "Shared team calendar",
      "Unlimited calendar sync",
      "Meeting slots that respect focus time",
      "Workload view per person",
      "14-day free trial",
    ]),
    ctaLabel: "Start trial", ctaHref: "/#signup", popular: true, order: 2,
  },
});
site.entry(tiers, {
  id: "tier-org",
  values: {
    name: "Org", slug: "org", tagline: "For companies running many teams on one calendar.",
    priceMonthly: 29, priceYearly: 24, currency: "USD",
    ...tierFeatures([
      "Everything in Studio",
      "Cross-team availability",
      "Single sign-on and SCIM",
      "Audit log with one-year history",
      "A named onboarding contact",
    ]),
    ctaLabel: "Talk to us", ctaHref: "/about", popular: false, order: 3,
  },
});

const testimonials = site.model({
  name: "Testimonials",
  kind: "collection",
  fields: [
    { key: "quote", kind: "long-text" },
    { key: "name", kind: "text" },
    { key: "role", kind: "text" },
    image("avatar"),
    { key: "order", kind: "number" },
  ],
});

site.entry(testimonials, {
  id: "testimonial-mara",
  values: {
    quote: "We used to spend Monday morning arguing about when to meet. Now the week is already on one screen when we sit down, and the argument never starts.",
    name: "Mara Lind", role: "Operations lead, Quarto",
    avatar: imageUse(ASSET_IDS.mara, "Abstract geometric avatar in grey with a cobalt collar"), order: 1,
  },
});
site.entry(testimonials, {
  id: "testimonial-jonah",
  values: {
    quote: "Focus blocks are the feature I didn't know I needed. Orrery keeps my mornings clear, and meetings land in the afternoon without anyone asking.",
    name: "Jonah Reyes", role: "Staff engineer, Tessera",
    avatar: imageUse(ASSET_IDS.jonah, "Abstract geometric avatar on a cobalt disc"), order: 2,
  },
});
site.entry(testimonials, {
  id: "testimonial-priya",
  values: {
    quote: "Forty people across three time zones, and the workload view shows me who is overbooked before they tell me. Planning takes ten minutes instead of an hour.",
    name: "Priya Natarajan", role: "Head of delivery, Brightwater",
    avatar: imageUse(ASSET_IDS.priya, "Abstract geometric avatar with cobalt glasses"), order: 3,
  },
});

const faq = site.model({
  name: "FAQ",
  kind: "collection",
  fields: [
    { key: "question", kind: "text" },
    { key: "answer", kind: "markdown" },
    { key: "topic", kind: "choice", options: [{ value: "general", label: "General" }, { value: "billing", label: "Billing" }, { value: "security", label: "Security" }] },
    { key: "order", kind: "number" },
  ],
});

const FAQ: [id: string, topic: string, question: string, answer: string][] = [
  ["faq-calendars", "general", "Which calendars does Orrery work with?", "Google Calendar, Microsoft 365 and any calendar that publishes an **iCal feed**. Events sync both ways within a minute."],
  ["faq-replace", "general", "Do we have to move off our current calendar?", "No. Orrery sits on top of the calendars you already use. Remove it and every event is still where it was."],
  ["faq-focus", "general", "How do focus blocks work?", "Pick the hours you want protected. Orrery marks them busy for everyone else and suggests meeting slots around them."],
  ["faq-trial", "billing", "Is there a free trial?", "Solo is free for as long as you like. Studio comes with a **14-day trial**, and no card is needed to start it."],
  ["faq-yearly", "billing", "How does yearly billing work?", "Pay for twelve months up front and each month costs about 20% less: $10 instead of $12 on Studio, $24 instead of $29 on Org."],
  ["faq-seats", "billing", "What happens when someone joins or leaves?", "Seats are counted on the first of each month. Add people whenever you like; we charge the difference on the next invoice."],
  ["faq-cancel", "billing", "Can I cancel at any time?", "Yes. Cancel from the billing page and your plan runs to the end of the period you paid for. Export your data first if you want a copy."],
  ["faq-data", "security", "Where is our data stored?", "In the EU or the US — you choose when you create the workspace. Event details are encrypted at rest, and Org adds SSO and an audit log."],
];
FAQ.forEach(([id, topic, question, answer], index) => site.entry(faq, { id, values: { question, answer, topic, order: index + 1 } }));

const about = site.model({
  name: "About",
  kind: "single",
  fields: [
    text("eyebrow"), text("heading"), long("intro"), image("image"), { key: "body", kind: "markdown" },
    text("contactEyebrow"), text("contactHeading"), long("contactIntro"),
    text("formHeading"), text("formDone", "Form success text"),
  ],
});
site.entry(about, {
  id: "about-orrery",
  values: {
    eyebrow: "About",
    heading: "We make the week legible",
    intro: "Orrery is a small team building one calendar for the people who have to make everyone else's calendar work.",
    image: imageUse(ASSET_IDS.team, "Four abstract figures around a table beneath a large wall calendar"),
    contactEyebrow: "Contact",
    contactHeading: "Contact",
    contactIntro: "Questions about Org, a partnership or a bug? We answer within one working day.",
    formHeading: "Write to us",
    formDone: "Thanks — in this demo, your message was not sent anywhere.",
    body: [
      "## Why we started",
      "",
      "We ran operations for teams that shipped on time and still lost Monday mornings to scheduling. The information was all there, split across five calendars and a spreadsheet nobody trusted.",
      "",
      "An orrery is a model of the solar system: every part moving on its own orbit, and all of them visible at once. That is what we wanted for a team's week.",
      "",
      "## How we work",
      "",
      "- We are eleven people in Lisbon, Toronto and remote.",
      "- We plan our own week in Orrery, every Monday, in about ten minutes.",
      "- We ship small changes every week and write about them in the changelog.",
    ].join("\n"),
  },
});

const legalPages = site.model({
  name: "Legal pages",
  kind: "collection",
  description: "The small print. Every entry is a page of its own.",
  fields: [text("title"), { key: "slug", kind: "slug" }, long("intro"), { key: "body", kind: "markdown" }, ...sharingFields],
});
site.entry(legalPages, {
  id: "legal-privacy",
  values: {
    title: "Privacy", slug: "privacy", intro: "Last updated 1 September 2026.",
    description: "What this demo keeps, which is nothing, and what a real Orrery would collect.", keywords: "privacy, data",
    body: [
      "Orrery is a fictional product, and this is a demo site. Nothing you type on it leaves your browser: the signup and contact forms only pretend to send.",
      "",
      "## What a real Orrery would collect",
      "",
      "- Your name and work email, to create your account.",
      "- Calendar events you connect, to show them in your week. We read titles and times; attachments stay where they are.",
      "- Billing details, handled by our payment processor. We never see full card numbers.",
      "",
      "## What we would never do",
      "",
      "- Sell your data or show you advertising.",
      "- Read the content of events you mark private.",
      "- Keep your data after you delete your workspace. Deletion finishes within 30 days.",
      "",
      "## Contact",
      "",
      "Questions about privacy go to the [contact form](/about), which, on this demo, sends nothing.",
    ].join("\n"),
  },
});
site.entry(legalPages, {
  id: "legal-terms",
  values: {
    title: "Terms", slug: "terms", intro: "Last updated 1 September 2026.",
    description: "The sample terms of a fictional service: accounts, plans, billing and your data.", keywords: "terms, billing",
    body: [
      "These terms describe a fictional service on a demo site. They are sample copy, not an offer or a contract.",
      "",
      "## Your account",
      "",
      "You are responsible for the calendars you connect and for the people you invite. Keep your password to yourself; Org workspaces can require single sign-on instead.",
      "",
      "## Plans and billing",
      "",
      "- Solo is free. Studio and Org are billed per person, monthly or yearly.",
      "- Yearly plans are paid up front and cost about 20% less per month.",
      "- You can cancel at any time. Your plan runs to the end of the paid period.",
      "",
      "## Your data",
      "",
      "Your events stay yours. You can export everything at any time, and we delete it when you close the workspace.",
      "",
      "## Changes",
      "",
      "If these terms change, we tell workspace owners by email 30 days before the change applies.",
    ].join("\n"),
  },
});

// Item compositions (detached) and their mappings

const once = { kind: "collection" as const, limit: 1 };
const inOrder = { kind: "collection" as const, sort: [{ field: "order", direction: "asc" as const }] };

const navigationLink = site.page({ name: "Navigation link", root: [node("land.nav-link", {}, {}, "navigation-link")] });
const navigationIn = (name: string, field: "inHeader" | "inFooter") => site.mapping({
  name,
  model: navigationLinks,
  composition: navigationLink,
  mode: { ...inOrder, conditions: [{ field, operator: "equals", value: true }] },
  bindings: fill("navigation-link", { label: "label", href: "href" }),
});
const headerLinks = navigationIn("Header link", "inHeader");
const footerLinks = navigationIn("Footer link", "inFooter");

// What several pages share, each filled from the one entry of "Site copy".
const shared = (name: string, block: NodeInput, props: Record<string, string>) => site.mapping({
  name,
  model: siteCopy,
  composition: site.page({ name, root: [block] }),
  mode: once,
  bindings: fill(block.id!, props),
});
const headerButton = shared("Header button", node("land.button", { href: "/#signup", variant: "secondary", size: "md" }, {}, "header-button"), { label: "headerButton" });
const footer = shared("Footer", node("land.footer", { creditHref: "https://zudo-composer.zudolab.dev" }, {}, "footer"), { smallPrint: "smallPrint", creditLabel: "creditLabel" });
const callToAction = shared("Call to action", node("land.cta-band", { buttonHref: "/#signup" }, {}, "call-to-action"), { heading: "callHeading", lead: "callLead", buttonLabel: "callButton" });
const pricingTable = shared("Pricing table", node("land.pricing-table", { defaultBilling: "monthly", currency: "USD" }, {}, "pricing-table"), { yearlyNote: "yearlyNote" });

const featureCard = site.page({ name: "Feature card", root: [node("land.feature-item", {}, {}, "feature-card")] });
const featureCardsOn = (name: string, page: string) => site.mapping({
  name,
  model: featureCards,
  composition: featureCard,
  mode: { ...inOrder, conditions: [{ field: "page", operator: "equals", value: page }] },
  bindings: fill("feature-card", { icon: "icon", title: "title", body: "body", emphasis: "highlighted" }),
});
const homeFeatureCards = featureCardsOn("Home feature card", "home");
const allFeatureCards = featureCardsOn("Feature card", "features");

const stepMapping = site.mapping({
  name: "Step",
  model: steps,
  composition: site.page({ name: "Step", root: [node("land.step", {}, {}, "step")] }),
  mode: inOrder,
  bindings: fill("step", { number: "order", title: "title", body: "body" }),
});

const tierItem = site.page({ name: "Pricing tier", root: [node("land.pricing-tier", {}, {}, "tier")] });
const tierMapping = site.mapping({
  name: "Pricing tier",
  model: tiers,
  composition: tierItem,
  mode: inOrder,
  bindings: [
    ...["name", "tagline", "currency", "ctaLabel", "ctaHref", "priceMonthly", "priceYearly", "popular", "order"].map((field) => ({ field, nodeId: "tier", prop: field })),
    ...Array.from({ length: TIER_FEATURE_SLOTS }, (_, index) => ({ field: `feature${index + 1}`, nodeId: "tier", prop: `feature${index + 1}` })),
  ],
});

const testimonialItem = site.page({ name: "Testimonial", root: [node("land.testimonial", {}, {}, "testimonial")] });
const testimonialMapping = site.mapping({
  name: "Testimonial",
  model: testimonials,
  composition: testimonialItem,
  mode: inOrder,
  bindings: [...fill("testimonial", { quote: "quote", name: "name", role: "role", order: "order" }), ...picture("testimonial", "avatar")],
});

const faqItem = site.page({ name: "FAQ item", root: [node("land.faq-item", {}, {}, "faq-item")] });
const faqBindings = fill("faq-item", { question: "question", answer: "answer", topic: "topic", order: "order" });
const faqMapping = site.mapping({
  name: "FAQ item",
  model: faq,
  composition: faqItem,
  mode: inOrder,
  bindings: faqBindings,
});
const billingFaqMapping = site.mapping({
  name: "Billing FAQ item",
  model: faq,
  composition: faqItem,
  mode: { ...inOrder, conditions: [{ field: "topic", operator: "equals", value: "billing" }] },
  bindings: faqBindings,
});

// Pages

const accordion = (id: string) => node("land.faq-accordion", { allowMultiple: false }, {}, id);

// The CTA band sits above the FAQ rather than beside the signup form, so its
// primary button and the form's never share a viewport (landing.md § 2.2).
const homePage = site.page({
  name: "Home",
  template: frame,
  root: [
    node("land.hero", { primaryHref: "#signup", secondaryHref: "/pricing" }, {}, "home-hero"),
    node("land.logo-strip", { count: 6 }, {}, "home-logos"),
    section([heading("home-views-heading"), node("land.feature-grid", { columns: "3" }, {}, "home-features")], "features"),
    section([heading("home-setup-heading"), node("land.steps-row", {}, {}, "home-steps")], "how"),
    section([node("land.image", { aspect: "16/10" }, {}, "home-workflow")]),
    section([heading("home-pricing-heading")], "pricing", "home-pricing"),
    section([node("land.stats", {}, {}, "home-stats")]),
    section([heading("home-customers-heading"), node("land.testimonials", {}, {}, "home-testimonials")]),
    holder("home-call"),
    section([heading("home-questions-heading"), accordion("home-faq")], "faq"),
    section([node("land.signup-form", {}, {}, "home-signup")], "signup"),
  ],
});
const homeMapping = site.mapping({
  name: "Home",
  model: homeContent,
  composition: homePage,
  bindings: [
    ...fill("home-hero", { eyebrow: "heroEyebrow", heading: "heroHeading", emphasis: "heroEmphasis", lead: "heroLead", primaryLabel: "heroMainButton", secondaryLabel: "heroSecondButton" }),
    ...picture("home-hero", "heroImage"),
    ...fill("home-logos", { caption: "logosCaption" }),
    ...fill("home-views-heading", { eyebrow: "viewsEyebrow", heading: "viewsHeading", intro: "viewsIntro" }),
    ...fill("home-setup-heading", { eyebrow: "setupEyebrow", heading: "setupHeading", intro: "setupIntro" }),
    ...picture("home-workflow", "workflowImage"),
    ...fill("home-pricing-heading", { eyebrow: "pricingEyebrow", heading: "pricingHeading", intro: "pricingIntro" }),
    ...fill("home-stats", Object.fromEntries([1, 2, 3].flatMap((at) => [`stat${at}Value`, `stat${at}Label`]).map((field) => [field, field]))),
    ...fill("home-customers-heading", { eyebrow: "customersEyebrow", heading: "customersHeading" }),
    ...fill("home-questions-heading", { eyebrow: "questionsEyebrow", heading: "questionsHeading" }),
    ...fill("home-signup", { heading: "signupHeading", lead: "signupLead", buttonLabel: "signupButton", successHeading: "signupDoneHeading", successText: "signupDoneText" }),
  ],
});

const pricingPage = site.page({
  name: "Pricing",
  template: frame,
  root: [
    section([heading("pricing-heading", { as: "h1" })], "", "pricing-plans"),
    section([node("land.comparison-note", {}, {}, "pricing-note")]),
    section([heading("pricing-questions-heading"), accordion("pricing-faq")]),
    holder("pricing-call"),
  ],
});
const pricingMapping = site.mapping({
  name: "Pricing",
  model: pricingContent,
  composition: pricingPage,
  bindings: [
    ...fill("pricing-heading", { eyebrow: "eyebrow", heading: "heading", intro: "intro" }),
    ...fill("pricing-note", { markdown: "note" }),
    ...fill("pricing-questions-heading", { eyebrow: "questionsEyebrow", heading: "questionsHeading" }),
  ],
});

const featuresPage = site.page({
  name: "Features",
  template: frame,
  root: [
    section([heading("features-heading", { as: "h1" }), node("land.feature-grid", { columns: "3" }, {}, "features-grid")]),
    section([node("land.split", { ratio: "1/1", reverse: false }, {
      media: [node("land.image", { aspect: "16/10" }, {}, "features-views-image")],
      copy: [heading("features-views-heading", { align: "start" }), node("land.prose", {}, {}, "features-views-body")],
    })]),
    holder("features-call"),
  ],
});
const featuresMapping = site.mapping({
  name: "Features",
  model: featuresContent,
  composition: featuresPage,
  bindings: [
    ...fill("features-heading", { eyebrow: "eyebrow", heading: "heading", intro: "intro" }),
    ...picture("features-views-image", "viewsImage"),
    ...fill("features-views-heading", { eyebrow: "viewsEyebrow", heading: "viewsHeading" }),
    ...fill("features-views-body", { markdown: "viewsBody" }),
  ],
});

const aboutPage = site.page({
  name: "About page",
  template: frame,
  root: [
    section([
      heading("about-heading", { as: "h1", align: "start" }),
      node("land.split", { ratio: "1/1", reverse: false }, {
        media: [node("land.image", { aspect: "4/3" }, {}, "about-image")],
        copy: [node("land.prose", {}, {}, "about-body")],
      }),
    ]),
    section([heading("about-contact-heading"), node("land.contact-form", {}, {}, "about-form")], "contact"),
  ],
});
const aboutMapping = site.mapping({
  name: "About page",
  model: about,
  composition: aboutPage,
  bindings: [
    ...fill("about-heading", { eyebrow: "eyebrow", heading: "heading", intro: "intro" }),
    ...picture("about-image", "image"),
    ...fill("about-body", { markdown: "body" }),
    ...fill("about-contact-heading", { eyebrow: "contactEyebrow", heading: "contactHeading", intro: "contactIntro" }),
    ...fill("about-form", { heading: "formHeading", successText: "formDone" }),
  ],
});

const legalPage = site.page({
  name: "Legal page",
  template: frame,
  root: [
    section([node("land.container", { width: "narrow" }, {
      content: [heading("legal-heading", { eyebrow: "Legal", as: "h1", align: "start" }), node("land.prose", {}, {}, "legal-body")],
    })]),
  ],
});
const legalMapping = site.mapping({
  name: "Legal page",
  model: legalPages,
  composition: legalPage,
  mode: { kind: "collection" },
  bindings: [...fill("legal-heading", { heading: "title", intro: "intro" }), ...fill("legal-body", { markdown: "body" })],
});

// Lists land in their hosts

site.attach(headerLinks, { nodeId: "frame-header", slotId: "nav" }, "header-links");
site.attach(headerButton, { nodeId: "frame-header", slotId: "action" }, "header-button");
site.attach(footer, { nodeId: "frame-footer", slotId: "content" }, "frame-footer");
site.attach(footerLinks, { nodeId: "footer", slotId: "nav" }, "footer-links");
site.attach(homeFeatureCards, { nodeId: "home-features", slotId: "items" }, "home-features");
site.attach(allFeatureCards, { nodeId: "features-grid", slotId: "items" }, "features-grid");
site.attach(stepMapping, { nodeId: "home-steps", slotId: "steps" }, "home-steps");
site.attach(tierMapping, { nodeId: "pricing-table", slotId: "tiers" }, "tiers");
site.attach(pricingTable, { nodeId: "home-pricing", slotId: "content" }, "home-pricing");
site.attach(pricingTable, { nodeId: "pricing-plans", slotId: "content" }, "pricing-plans");
for (const page of ["home", "pricing", "features"]) site.attach(callToAction, { nodeId: `${page}-call`, slotId: "content" }, `${page}-call`);
site.attach(testimonialMapping, { nodeId: "home-testimonials", slotId: "testimonials" }, "home-testimonials");
site.attach(faqMapping, { nodeId: "home-faq", slotId: "items" }, "home-faq");
site.attach(billingFaqMapping, { nodeId: "pricing-faq", slotId: "items" }, "pricing-faq");

// Sitemap

const featuresRoute = { title: "Features", slug: "features", mapping: featuresMapping, route: "single" as const };
const pricingRoute = { title: "Pricing", slug: "pricing", mapping: pricingMapping, route: "single" as const };
const aboutRoute = { title: "About", slug: "about", mapping: aboutMapping, route: "single" as const };
const legalRoute = { title: "Legal", mapping: legalMapping, route: "entry-field" as const, field: "slug", titleField: "title" };
const homeRoute = { title: "Home", mapping: homeMapping, route: "single" as const, children: [featuresRoute, pricingRoute, aboutRoute, legalRoute] };
const navigation = [featuresRoute, pricingRoute, aboutRoute].map((route) => ({ route }));

site.sitemap({ name: "Demo Landing sitemap", root: homeRoute, navigation: { primary: navigation, footer: navigation } });

export default site;
