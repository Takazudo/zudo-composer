import { h, type Component } from "@takazudo/zfb/zudo-react";
import type { ComposerComponentProvider } from "./component-provider";

/**
 * The component the configured pack shows Markdown with, if it has one. The
 * contract has no role for it, so it is the simplest component whose only text
 * is Markdown source. A callout or a question takes Markdown too, but asks for
 * a title besides.
 */
export function markdownComponent({ runtimeEntries }: ComposerComponentProvider): Component<{ markdown: string }> | undefined {
  const [found] = runtimeEntries.flatMap(({ manifest, runtime }) => {
    const [text, ...others] = manifest.fields.filter(({ editor }) => editor.kind === "text");
    const plain = text?.editor.kind === "text" && text.editor.mode === "markdown-source" && others.length === 0 && manifest.slots.length === 0;
    return plain ? [{ prop: text.prop, manifest, component: runtime.component as Component<Record<string, unknown>> }] : [];
  }).sort((left, right) => left.manifest.fields.length - right.manifest.fields.length);
  return found && (({ markdown }) => h(found.component, { ...found.manifest.defaults, [found.prop]: markdown }));
}
