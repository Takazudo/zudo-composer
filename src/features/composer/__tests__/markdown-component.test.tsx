import type { Child } from "@takazudo/zfb/zudo-react";
import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import { describe, expect, it } from "vitest";
import { render } from "../../../test/render";
import { createComposerComponentProvider } from "../component-provider";
import { markdownComponent } from "../markdown-component";

const text = <const P extends string>(prop: P, label: string) => ({ prop, label, schema: { type: "string" }, editor: { kind: "text" } }) as const;
const markdown = <const P extends string>(prop: P) => ({ prop, label: "Text", schema: { type: "string" }, editor: { kind: "text", multiline: true, mode: "markdown-source" } }) as const;
const common = <const I extends string>(id: I) => ({ id, schemaVersion: 1, title: id, category: "Text", description: "", source: { module: "pack/components", exportKind: "named", exportName: id } }) as const;

const callout = defineComponent<{ title: string; body: string }>()((props: { title: string; body: string }): Child => <aside>{props.title}{props.body}</aside>,
  { ...common("callout"), defaults: { title: "Note", body: "" }, fields: [text("title", "Title"), markdown("body")] });
const article = defineComponent<{ source: string; dropCap: boolean }>()((props: { source: string; dropCap: boolean }): Child => <article data-drop-cap={String(props.dropCap)}>{props.source}</article>,
  { ...common("article"), defaults: { source: "Write here.", dropCap: true }, fields: [markdown("source"), { prop: "dropCap", label: "Drop cap", schema: { type: "boolean" }, editor: { kind: "boolean" } }] });
const prose = defineComponent<{ copy: string }>()((props: { copy: string }): Child => <section>{props.copy}</section>,
  { ...common("prose"), defaults: { copy: "" }, fields: [markdown("copy")] });

const found = (...components: Parameters<typeof defineComponentPack>[0]["components"]) =>
  markdownComponent(createComposerComponentProvider(defineComponentPack({ packId: "pack", packVersion: "1.0.0", components }) as never));
const shown = (view: Child) => render(view).container.firstElementChild!.outerHTML;

describe("the component Markdown is shown with", () => {
  it("is the simplest one whose only text is Markdown, whatever it is called", () => {
    const Component = found(callout, article, prose)!;
    expect(shown(<Component markdown="*Hello*" />)).toBe("<section>*Hello*</section>");
  });

  it("keeps the component's own settings", () => {
    const Component = found(callout, article)!;
    expect(shown(<Component markdown="*Hello*" />)).toBe('<article data-drop-cap="true">*Hello*</article>');
  });

  it("is none where every component wants a title besides", () => {
    expect(found(callout)).toBeUndefined();
  });
});
