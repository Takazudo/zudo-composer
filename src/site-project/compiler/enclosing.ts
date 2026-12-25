import type { ContentEntryRef } from "../../content/model";
import type { EnclosingEntries } from "../../mapping/resolver/collection";
import type { SiteCompiledRoute } from "./types";

type Page = Pick<SiteCompiledRoute, "selectedEntry" | "ancestors">;

/** What encloses the lists of one page: the Entry it is made from, then those of the pages above it. */
export function pageEntries({ selectedEntry, ancestors }: Page): EnclosingEntries {
  return [selectedEntry, ...ancestors.map((page) => page.selectedEntry).reverse()].flatMap((entry) => entry ?? []);
}

/** What encloses the lists in one rendered component, whose own Entries are listed from the outside in. */
export function enclosingEntries({ entries }: { readonly entries: readonly ContentEntryRef[] }, page: Page): EnclosingEntries {
  return [...[...entries].reverse(), ...pageEntries(page)];
}
