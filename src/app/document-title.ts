import type { Scope } from "@takazudo/zfb/zudo-react";

export const PRODUCT_TITLE = "zudo-composer";

/** What is open first, so tabs and history read "Home · Sample Studio · zudo-composer". */
export function documentTitle(...parts: readonly (string | null | undefined)[]): string {
  return [...parts.map((part) => part?.trim()).filter(Boolean), PRODUCT_TITLE].join(" · ");
}

/** Keeps the tab title in step with what a destination shows. */
export function bindDocumentTitle(scope: Scope, read: () => readonly (string | null | undefined)[]): void {
  scope.effect(() => { document.title = documentTitle(...read()); });
  scope.onCleanup(() => { document.title = PRODUCT_TITLE; });
}
