/**
 * The editor measured against the approved design on the installed source host:
 * sizes at every window where the layout changes, colours in both themes. The
 * numbers were read from the design itself, so a failure here means the editor
 * moved away from it. Change a number only together with the design.
 */

import { expect, type Page } from "@playwright/test";
import { expectAccessible } from "./accessibility";
import { test } from "./host-test";
import { openStudio } from "./studio";

/** Both sides of every width at which the layout changes, and the low window with tighter rows. */
const WINDOWS = [[1440, 900], [1280, 720], [1050, 900], [1049, 900], [860, 900], [859, 900], [390, 844], [320, 740]] as const;

/** In the dark theme and in the light one. */
const COLOURS = {
  rail: ["#080d13", "#f6f8fb"],
  page: ["#0b1118", "#ffffff"],
  surface: ["#111820", "#ffffff"],
  raised: ["#202936", "#e4eaf2"],
  soft: ["#192b41", "#e8f1ff"],
  selected: ["#1c3048", "#deedff"],
  line: ["#2a333e", "#d9dfe8"],
  "strong line": ["#414d5e", "#b8c3d2"],
  text: ["#e6ebf3", "#172132"],
  muted: ["#a1adbc", "#536177"],
  faint: ["#8492a4", "#5e6e84"],
  accent: ["#73b1ff", "#1863c3"],
  "strong accent": ["#92c3ff", "#0750aa"],
  "on accent": ["#07192e", "#ffffff"],
} as const;

type Colour = keyof typeof COLOURS;
/** One number for every window, or one per window; null where the part does not show. */
type Size = number | readonly (number | null)[];
type Part = readonly [name: string, selector: string, sizes: Readonly<Record<string, Size>>, colours?: Readonly<Record<string, Colour>>];

// In a grouped run Content adds an unfinished first row and restores article-small-loops
// as a draft. Both the state colour and the editor location need a published article.
const ARTICLE = "article-moving-parts";
const ARTICLE_ROW = `.cms-entry[href$="entry=${ARTICLE}"]`;

const PARTS = {
  page: [
    ["bar", ".cms-bar", { height: [60, 54, 60, 60, 60, 53, 50, 50] }, { "background-color": "rail", "border-bottom-color": "line" }],
    ["product name", ".cms-logo b", { "font-size": [16, 16, 16, 16, 16, null, null, null], "font-weight": [710, 710, 710, 710, 710, null, null, null] }, { color: "text" }],
    ["open destination", ".cms-topnav [aria-current]", { height: [59, 53, 59, 59, 59, 52, 49, 49], "font-size": [14, 14, 14, 14, 14, 14, 12, 12], "font-weight": 540 }, { color: "accent" }],
    ["other destination", ".cms-topnav a:not([aria-current])", { height: [59, 53, 59, 59, 59, 52, 49, 49] }, { color: "muted" }],
    ["search button", ".cms-find", { height: [32, 32, 32, 26, 26, 26, 32, 32] }, { color: "muted" }],
    ["title row", ".cms-titlebar", { height: [82, 67, 82, 82, 82, 65, 59, 59], "padding-left": [26.21, 23.3, 17, 13, 13, 13, 8, 8] }, { "background-color": "surface" }],
    ["title", ".cms-titlebar h1", { "font-size": [23.76, 21.12, 21, 21, 21, 20, 19, 19], "font-weight": 655 }, { color: "text" }],
    ["primary button", ".cms-titlebar .cms-btn--primary", { height: [37, 37, 37, 37, 37, 34, 34, 34], "border-top-left-radius": 6, "font-size": [14, 14, 14, 14, 14, 14, 13, 13], "font-weight": 640 }, { "background-color": "accent", color: "on accent" }],
    ["rail", ".cms-rail", { width: [272.2, 248, 234, 278, 278, 278, 278, 278] }, { "background-color": "rail", "border-right-color": "line" }],
    ["rail heading", ".cms-rail-top h2", { "font-size": 15, "font-weight": 620 }, { color: "text" }],
    ["map button", ".cms-rail-top .cms-btn", { height: 29, "font-size": 13 }, { "background-color": "surface", color: "muted", "border-top-color": "line" }],
    ["rail filter", ".cms-rail .cms-search", { height: 35 }, { "background-color": "surface", "border-top-color": "line" }],
    ["page row", ".cms-page-row:not(.cms-page-row--selected)", { height: [39, 36, 39, 39, 39, 39, 36, 36] }],
    ["page name", ".cms-page-row:not(.cms-page-row--selected) a", { "font-size": 14, "font-weight": 400 }, { color: "text" }],
    ["open page", ".cms-page-row--selected", {}, { "background-color": "selected" }],
    ["open page name", ".cms-page-row--selected a", { "font-weight": 610 }, { color: "strong accent" }],
    ["drafts row", ".cms-rail-foot", { height: 57, "font-size": 14 }, { color: "muted", "border-top-color": "line" }],
    ["tab bar", ".cms-tabs", { height: [53, 49, 53, 53, 53, 48, 48, 48], "padding-left": [26.21, 23.3, 11, 17, 17, 22, 17, 11] }, { "border-bottom-color": "line" }],
    ["open tab", ".cms-tabs [aria-selected='true']", { height: [52, 48, 52, 52, 52, 47, 47, 47], "font-size": [14, 14, 13, 14, 13, 14, 13, 13], "font-weight": 570 }, { color: "text", "border-bottom-color": "text" }],
    ["other tab", ".cms-tabs [aria-selected='false']", { "font-weight": 570 }, { color: "muted" }],
    ["middle pane", ".cms-middle", { width: [502.2, 443.8, 350.9, 451.1, 369.8, 859, 390, 320] }, { "background-color": "page" }],
    ["preview bar", ".cms-viewbar", { height: [53, 49, 53, 53, 53, null, null, null] }, { "background-color": "surface", "border-bottom-color": "line" }],
    ["preview size", ".cms-seg--devices", { height: [34, 34, 34, 34, 34, null, null, null] }, { "background-color": "page" }],
    ["chosen preview size", ".cms-seg--devices [aria-pressed='true']", { width: [33, 33, 33, 33, 33, null, null, null], height: [26, 26, 26, 26, 26, null, null, null] }, { "background-color": "selected", color: "strong accent" }],
    ["preview foot", ".cms-viewfoot", { height: [56, 56, 56, 56, 56, null, null, null] }, { "background-color": "surface", "border-top-color": "line" }],
    ["chosen version", ".cms-viewfoot .cms-seg--versions [aria-pressed='true']", { height: [26, 26, 26, 26, 26, null, null, null], "font-size": [13, 13, 13, 13, 13, null, null, null] }, { "background-color": "raised", color: "text" }],
  ],
  metadata: [
    ["metadata heading", ".cms-meta-form h2", { "font-size": [18, 18, 16, 18, 16, 18, 16, 16], "font-weight": 630 }, { color: "text" }],
    ["template button", ".cms-template-pill", { height: 28, "font-size": 12 }, { "background-color": "surface", color: "muted" }],
    ["field name", ".cms-meta-form .cms-field__label", { "font-size": 13, "font-weight": 580 }, { color: "text" }],
    ["title field", ".cms-meta-form .cms-title-field", { height: 41 }],
    ["text box", ".cms-meta-form [data-content-field-id='page-keywords-field'] input", { height: 41, "font-size": [15, 15, 15, 15, 15, 15, 16, 16] }, { "background-color": "surface", "border-top-color": "strong line", color: "text" }],
    ["save bar", ".cms-meta-form .cms-save-bar", { height: [63, 63, 63, 63, 63, 63, 61, 61], "padding-left": [19, 19, 12, 19, 12, 19, 12, 12] }, { "background-color": "surface", "border-top-color": "line" }],
    ["save button", ".cms-meta-form .cms-save-bar .cms-btn--primary", { height: 36, "padding-left": [13, 13, 7, 13, 9, 13, 9, 7] }],
  ],
  structure: [
    ["source note", ".cms-source-note", { "padding-left": 14 }, { "background-color": "surface", "border-top-color": "line" }],
    ["source note title", ".cms-source-note b", { "font-size": 14, "font-weight": 620 }, { color: "text" }],
    ["component card", ".cms-struct-node > summary", { height: 63.8 }],
    ["component", ".cms-struct-node", { "border-top-left-radius": 6 }, { "background-color": "surface", "border-top-color": "line" }],
    ["component name", ".cms-struct-node .cms-node-info b", { "font-size": 14, "font-weight": 620 }, { color: "text" }],
    ["component note", ".cms-struct-node .cms-node-info span span", { "font-size": 13 }, { color: "muted" }],
  ],
  map: [
    ["map head", ".cms-map-head", { height: [53, 49, 53, 53, 53, 48, 48, 48] }, { "border-bottom-color": "line" }],
    ["map node", ".cms-map-page:not(.cms-map-page--selected) > .cms-map-node", { "border-top-left-radius": 6 }, { "background-color": "surface", "border-top-color": "strong line", color: "text" }],
    ["open map node", ".cms-map-page--selected > .cms-map-node", {}, { "background-color": "soft", "border-top-color": "accent" }],
    ["map node name", ".cms-map-page:not(.cms-map-page--selected) > .cms-map-node b", { "font-size": 14, "font-weight": 620 }],
    ["zoom controls", ".cms-zoom", { height: 42 }, { "background-color": "surface", "border-top-color": "line" }],
  ],
  list: [
    ["type row", ".cms-type-line", { height: [37, 33, 37, 37, 37, 37, 37, 33] }],
    ["open type", ".cms-type-line--selected", {}, { "background-color": "selected" }],
    ["type name", ".cms-type-line:not(.cms-type-line--selected) .cms-type-row span", { "font-size": [14, 13, 14, 14, 14, 14, 14, 13], "font-weight": 400 }, { color: "muted" }],
    ["type count", ".cms-type-line:not(.cms-type-line--selected) .cms-type-row small", { "font-size": 12 }, { color: "faint" }],
    ["kind filter", ".cms-type-filters", { height: 35 }],
    ["list tools", ".cms-collection-tools", { height: 37 }],
    ["add entry", ".cms-collection-tools .cms-create", { height: 37, "font-size": [14, 14, 13, 14, 13, 14, 13, 13] }, { "background-color": "accent", color: "on accent" }],
    ["state filters", ".cms-list-filters", { height: 44 }, { "border-bottom-color": "line" }],
    ["chosen state", ".cms-filter-tabs [aria-pressed='true']", { "font-size": [13, 13, 11.5, 13, 11.5, 13, 12, 11.5] }, { color: "strong accent" }],
    ["entry row", ARTICLE_ROW, { "min-height": [74, 64, 74, 74, 74, 74, 64, 64], "padding-left": [12, 12, 10, 12, 10, 11, 12, 10], "column-gap": [9, 9, 8, 9, 8, 12, 9, 8] }],
    ["entry number", `${ARTICLE_ROW} .cms-entry__index`, { "font-size": [13, 13, 12, 13, 12, 13, 12, 12] }, { color: "faint" }],
    ["entry title", `${ARTICLE_ROW} .cms-entry__title`, { "font-size": [15, 15, 14, 15, 14, 15, 14, 14], "font-weight": 610 }, { color: "text" }],
    ["entry subtitle", `${ARTICLE_ROW} .cms-entry__sub`, { "font-size": 13 }, { color: "muted" }],
    ["entry state", `${ARTICLE_ROW} .cms-life[aria-label="Published"]`, { "font-size": 12 }, { color: "muted" }],
  ],
  editor: [
    ["editor head", ".cms-middle .cms-edit-top", { height: [75, 65, 75, 75, 75, 75, 65, 65], "padding-left": 13 }, { "border-bottom-color": "line" }],
    ["entry heading", ".cms-middle .cms-heading-pair h2", { "font-size": 17, "font-weight": 620 }, { color: "text" }],
    ["place button", ".cms-middle .cms-occurrence[aria-pressed='true']", { height: 31, "font-size": 13 }, { "background-color": "soft", color: "strong accent" }],
    ["editor field name", ".cms-middle .cms-edit-form .cms-field__label", { "font-size": 13, "font-weight": 580 }, { color: "text" }],
    ["editor text box", ".cms-middle .cms-edit-form .cms-field input", { height: 38, "font-size": [15, 15, 15, 15, 15, 15, 16, 16], "border-top-left-radius": 6 }, { "background-color": "surface", "border-top-color": "strong line" }],
    ["editor save bar", ".cms-middle .cms-save-bar", { height: [63, 63, 63, 63, 63, 63, 61, 61] }],
  ],
  search: [
    ["dialog", "dialog[open]", { width: [600, 600, 600, 600, 600, 600, 356, 286], "border-top-left-radius": 11 }, { "background-color": "surface", "border-top-color": "strong line" }],
    ["dialog title row", "dialog[open] .cms-dialog__header", { height: 57 }, { "border-bottom-color": "line" }],
    ["dialog title", "dialog[open] .cms-dialog__title", { "font-size": 16, "font-weight": 620 }, { color: "text" }],
    ["dialog search", "dialog[open] .cms-search", { height: 42 }],
    ["result row", "dialog[open] .cms-result", { height: 40.9, "font-size": 14 }],
  ],
  "full preview": [
    ["full preview bar", ".cms-viewbar", { height: [58, 58, 58, 58, 58, 54, 54, 54] }, { "background-color": "surface" }],
    ["back button", ".cms-back", { height: 36, "font-size": 14 }, { color: "text" }],
    ["edit switch", ".cms-tool-edit", { height: [30.9, 30.9, 30.9, 30.9, 30.9, 30.9, 28, 28] }],
    ["full preview foot", ".cms-viewfoot", { height: [40, 40, 40, 40, 40, 48, 48, 48] }],
  ],
  files: [
    ["list row", ".cms-page-row--files .cms-page-row__main", { height: [39, 36, 39, 39, 39, 39, 36, 36], "font-size": 14 }],
    ["files toolbar", ".cms-asset-bar", { height: [57, 57, 57, 57, 57, 57, 94, 94], "padding-left": [26.21, 23.3, 17, 17, 17, 22, 16, 16] }],
    // The menu is as wide as its longest word in the reader's font, and the search takes the rest.
    ["file search", ".cms-asset-bar .cms-search", { height: 36 }, { "background-color": "surface", "border-top-color": "line" }],
    ["sort menu", ".cms-asset-bar .cms-select", { height: 36, "font-size": 13 }, { "background-color": "surface", color: "text" }],
    ["chosen view", ".cms-asset-bar .cms-seg [aria-pressed='true']", { width: [33, 33, 33, 33, 33, 33, 27, 27], height: 26 }, { "background-color": "selected", color: "strong accent" }],
    ["open list", ".cms-asset-head h2", { "font-size": [17, 17, 17, 17, 17, 17, 15, 15], "font-weight": 620 }, { color: "text" }],
    ["chosen kind", ".cms-asset-kinds [aria-pressed='true']", { height: 28, "font-size": 13 }, { "background-color": "selected", color: "strong accent" }],
    ["tile", ".cms-asset-tile", { width: [236.3, 206.9, 223, 219.7, 245, 261, 173, 138], "border-top-left-radius": 8 }, { "background-color": "soft", "border-top-color": "accent" }],
    ["tile picture", ".cms-asset-tile .cms-asset-thumb", { height: [152.2, 133, 143.5, 141.3, 157.8, 168.2, 111, 88.3] }, { "background-color": "raised" }],
    ["tile name", ".cms-asset-tile .cms-asset-desc b", { "font-size": [14, 14, 14, 14, 14, 14, 13, 13], "font-weight": 560 }, { color: "text" }],
    ["tile facts", ".cms-asset-tile .cms-asset-desc > span", { "font-size": 12 }, { color: "muted" }],
    ["tile uses", ".cms-asset-tile .cms-asset-usage", { height: 22, "font-size": 11 }],
    ["upload hint", ".cms-upload-hint", { height: 52, "font-size": [12, 12, 12, 12, 12, 12, 11, 11] }, { color: "muted", "border-top-color": "line" }],
  ],
  "file details": [
    ["details pane", ".cms-inspector", { width: [374.4, 332.8, 324, 324, 324, 859, 390, 320] }, { "background-color": "surface" }],
    ["details head", ".cms-inspector__head", { height: [53, 49, 53, 53, 53, 49, 49, 49] }, { "border-bottom-color": "line" }],
    ["details heading", ".cms-inspector__head h2", { "font-size": 15, "font-weight": 620 }, { color: "text" }],
    ["large picture", ".cms-asset-hero", { width: [331.4, 289.8, 281, 281, 281, 817, 348, 278], height: [234, 187.2, 234, 234, 234, 297, 278.5, 244.2] }, { "background-color": "page" }],
    ["file name", ".cms-inspector__part h3", { "font-size": 15, "font-weight": 620 }, { color: "text" }],
    ["file facts", ".cms-inspector__part p", { "font-size": 13 }, { color: "muted" }],
    ["download button", ".cms-inspector__actions .cms-btn", { height: 32, "font-size": 13 }, { "background-color": "surface", color: "text", "border-top-color": "strong line" }],
    ["use", ".cms-inspector__row", { width: [331.4, 289.8, 281, 281, 281, 817, 348, 278], height: 59.1 }],
    ["use title", ".cms-inspector__row b", { "font-size": 13, "font-weight": 540 }, { color: "text" }],
    ["use place", ".cms-inspector__row span span", { "font-size": 12 }, { color: "muted" }],
    ["version picture", ".cms-asset-version .cms-asset-version__thumb", { width: 45, height: 42 }],
    ["version", ".cms-asset-version b", { "font-size": 13, "font-weight": 540 }, { color: "text" }],
    ["checksum", ".cms-asset-version code", { "font-size": 11 }, { color: "muted" }],
    ["trash button", ".cms-asset-trash", { height: 32, "font-size": 13 }],
  ],
} satisfies Record<string, readonly Part[]>;

/** The given properties of the first match on screen, as numbers or as #rrggbb; null without a match. */
const measure = (page: Page, wanted: readonly (readonly [selector: string, property: string])[]) => page.evaluate((list) => list.map(([selector, property]) => {
  const element = [...document.querySelectorAll(selector)].find((candidate) => candidate.getClientRects().length > 0);
  if (!element) return null;
  const value = getComputedStyle(element).getPropertyValue(property);
  const channels = value.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1);
  return channels ? `#${channels.map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}` : Number.parseFloat(value);
}), wanted);

/** Fails with a line for every property that is not as designed. */
async function expectDesign(page: Page, at: string, parts: readonly Part[], designed: (part: Part) => readonly (readonly [property: string, value: number | string | null])[]): Promise<void> {
  const wanted = parts.flatMap((part) => designed(part).map(([property, value]) => ({ name: part[0], selector: part[1], property, value })));
  await expect.poll(async () => {
    const found = await measure(page, wanted.map(({ selector, property }) => [selector, property]));
    return wanted.flatMap(({ name, property, value }, index) => {
      const actual = found[index]!;
      const same = typeof value === "number" && typeof actual === "number" ? Math.abs(value - actual) <= 0.6 : value === actual;
      return same ? [] : [`${at}: ${name}, ${property} ${actual} instead of ${value}`];
    });
  }).toEqual([]);
}

const sizesAt = (window: number) => ([, , sizes]: Part) => Object.entries(sizes).map(([property, size]) => [property, typeof size === "number" ? size : size[window]!] as const);
const coloursIn = (theme: "dark" | "light") => ([, , , colours = {}]: Part) => Object.entries(colours).map(([property, colour]) => [property, COLOURS[colour][theme === "dark" ? 0 : 1]] as const);

const JOURNAL = "/sitemapper?provider=sitemap-filesystem&sitemap=sample-studio-sitemap&page=journal-node";
const ARTICLES = "/content?provider=content-filesystem&model=journal-articles";
const SCREENS: Record<keyof typeof PARTS, { path: string; ready: string; rail?: boolean; open?: (page: Page) => Promise<void> }> = {
  page: { path: JOURNAL, ready: ".cms-viewfoot", rail: true },
  metadata: { path: `${JOURNAL}&view=metadata`, ready: ".cms-meta-form" },
  structure: { path: `${JOURNAL}&view=structure`, ready: ".cms-struct-node" },
  map: { path: `${JOURNAL}&view=map`, ready: ".cms-map-page--selected" },
  list: { path: ARTICLES, ready: ARTICLE_ROW, rail: true },
  editor: { path: `${ARTICLES}&entry=${ARTICLE}`, ready: ".cms-occurrence[aria-pressed='true']" },
  search: { path: JOURNAL, ready: "dialog[open] .cms-result", open: (page) => page.keyboard.press("Control+k") },
  "full preview": { path: JOURNAL, ready: ".cms-back", open: (page) => page.getByRole("button", { name: "Open preview" }).click() },
  files: { path: "/assets", ready: ".cms-asset-tile", rail: true },
  "file details": { path: "/assets?provider=asset-files&asset=assets-73126e8e-0797-47b4-b609-d260e231f234", ready: ".cms-inspector__row" },
};

for (const [name, screen] of Object.entries(SCREENS)) {
  const parts: readonly Part[] = PARTS[name as keyof typeof PARTS];
  test(`${name} has the design's sizes and colours, and axe finds nothing`, async ({ page, documentReady }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await openStudio(page, documentReady, screen.path, { width: 1440, height: 900 });
    await screen.open?.(page);
    await expect(page.locator(screen.ready).first()).toBeVisible();
    for (const theme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expectDesign(page, theme, parts, coloursIn(theme));
      await expectAccessible(page, theme);
    }
    for (const [index, [width, height]] of WINDOWS.entries()) {
      await page.setViewportSize({ width, height });
      if (screen.rail && width === 1049) await page.getByRole("button", { name: "Open navigation" }).click();
      await expectDesign(page, `${width}x${height}`, parts, sizesAt(index));
      if (width === 390) await expectAccessible(page, `${width}x${height}`);
    }
  });
}

test("controls answer the pointer as designed", async ({ page, documentReady }) => {
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await openStudio(page, documentReady, JOURNAL, { width: 1440, height: 900 });
    for (const part of [
      ["primary button", ".cms-titlebar .cms-btn--primary", {}, { "background-color": "strong accent", color: "on accent" }],
      ["other destination", ".cms-topnav a:not([aria-current])", {}, { color: "text" }],
      ["page row", ".cms-page-row:not(.cms-page-row--selected)", {}, { "background-color": "surface" }],
    ] satisfies Part[]) {
      await page.locator(part[1]).first().hover();
      await expectDesign(page, `${colorScheme}, pointed at`, [part], coloursIn(colorScheme));
    }
  }
});
