import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { markdown, markdownKeymap, insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { ResolvedTheme } from "../../theme/theme";
import { applyMarkdownFormat, type MarkdownFormat } from "./markdown-formatting";

const externalValue = Annotation.define<boolean>();

const semanticHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: "var(--sg-content-markdown-syntax-heading)", fontWeight: "700" },
  { tag: [tags.strong, tags.emphasis], color: "var(--sg-content-markdown-syntax-emphasis)" },
  { tag: [tags.link, tags.url], color: "var(--sg-content-markdown-syntax-link)" },
  { tag: [tags.monospace, tags.processingInstruction], color: "var(--sg-content-markdown-syntax-code)" },
  { tag: tags.quote, color: "var(--sg-content-markdown-syntax-quote)" },
]);

const editorTheme = EditorView.theme({
  "&": {
    maxHeight: "420px",
    color: "var(--sg-content-markdown-editor-fg)",
    backgroundColor: "var(--sg-content-markdown-editor-bg)",
    fontSize: "15px",
  },
  // The frame around the editor marks the focus.
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { overflow: "auto", fontFamily: "inherit", lineHeight: "1.8" },
  ".cm-content": {
    minHeight: "240px",
    padding: "8px 6px",
    caretColor: "var(--sg-content-markdown-editor-caret)",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "var(--sg-content-markdown-editor-selection)",
  },
  ".cm-cursor": { borderLeftColor: "var(--sg-content-markdown-editor-caret)" },
  ".cm-gutters": {
    color: "var(--color-muted)",
    backgroundColor: "var(--sg-content-markdown-editor-bg)",
    borderRightColor: "var(--color-border)",
  },
});

export interface MarkdownEditorController {
  readonly view: EditorView;
  setValue(value: string): void;
  /** Formats the selection as one step that can be undone. */
  format(format: MarkdownFormat): void;
  setTheme(theme: ResolvedTheme): void;
  /** Mark the source invalid and name the element that explains why. */
  setInvalid(invalid: boolean, describedBy?: string): void;
  destroy(): void;
}

export interface CreateMarkdownEditorOptions {
  parent: HTMLElement;
  value: string;
  /** Space-separated ids naming the editor — its label, and its kind hint. */
  labelledBy: string;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
  theme: ResolvedTheme;
  onChange(value: string): void;
}

/** Imperative lifecycle boundary used by the editor wrappers and focused tests. */
export function createMarkdownEditor(options: CreateMarkdownEditorOptions): MarkdownEditorController {
  const themeCompartment = new Compartment();
  const validityCompartment = new Compartment();
  const validity = (invalid: boolean | undefined, describedBy: string | undefined) => EditorView.contentAttributes.of({
    ...(invalid ? { "aria-invalid": "true" } : {}),
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
  });
  const state = EditorState.create({
    doc: options.value,
    extensions: [
      history(),
      markdown(),
      syntaxHighlighting(semanticHighlightStyle),
      EditorView.lineWrapping,
      editorTheme,
      themeCompartment.of(EditorView.darkTheme.of(options.theme === "dark")),
      EditorView.contentAttributes.of({
        "aria-labelledby": options.labelledBy,
        "aria-multiline": "true",
        ...(options.required ? { "aria-required": "true" } : {}),
        autocorrect: "off",
        autocomplete: "off",
        autocapitalize: "off",
        spellcheck: "true",
        writingsuggestions: "false",
      }),
      validityCompartment.of(validity(options.invalid, options.describedBy)),
      keymap.of([
        { key: "Enter", run: insertNewlineContinueMarkup },
        ...defaultKeymap,
        ...historyKeymap,
        ...markdownKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || update.transactions.some((transaction) => transaction.annotation(externalValue))) return;
        options.onChange(update.state.doc.toString());
      }),
    ],
  });
  const view = new EditorView({ state, parent: options.parent });

  return {
    view,
    setValue(value) {
      if (value === view.state.doc.toString()) return;
      const { anchor, head } = view.state.selection.main;
      const max = value.length;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: EditorSelection.single(Math.min(anchor, max), Math.min(head, max)),
        annotations: [externalValue.of(true), Transaction.addToHistory.of(false)],
      });
    },
    format(format) { applyMarkdownFormat(view, format); },
    setTheme(theme) {
      view.dispatch({ effects: themeCompartment.reconfigure(EditorView.darkTheme.of(theme === "dark")) });
    },
    setInvalid(invalid, describedBy) {
      view.dispatch({ effects: validityCompartment.reconfigure(validity(invalid, describedBy)) });
    },
    destroy: () => view.destroy(),
  };
}
