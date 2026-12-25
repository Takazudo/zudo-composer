import type { Component } from "@takazudo/zfb/zudo-react";
import type { ComposerComponentProvider } from "./component-provider";

/**
 * The configured pack's Markdown renderer, if it has one.
 *
 * The component contract has no "renders Markdown" role, so the seam is the
 * public export name: a pack exporting `ProseMd` is the one the Content editor
 * shows formatted text with. Reaching for the package by name instead would pin
 * the editor to one pack.
 */
export function markdownComponent(provider: ComposerComponentProvider): Component<{ markdown: string }> | undefined {
  return provider.runtimeEntries.find(({ manifest }) => manifest.source.exportName === "ProseMd")?.runtime.component as Component<{ markdown: string }> | undefined;
}
