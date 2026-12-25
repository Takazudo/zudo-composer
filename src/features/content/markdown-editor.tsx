import { computed, getScope, Show, signal, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import {
  BoldIcon,
  HeadingIcon,
  InlineCodeIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  QuoteIcon,
} from "../../components/icons";
import { read, toSignal, type MaybeSignal } from "../../components/reactive";
import { Button, SegmentedControl } from "../../components/ui";
import { Keyed } from "../../runtime";
import type { ResolvedTheme } from "../../theme/theme";
import { resolvedThemeSignal } from "../../theme/use-resolved-theme";
import { applyMarkdownFormat, type MarkdownFormat } from "./markdown-formatting";
import type { MarkdownEditorController } from "./markdown-source";
export { createMarkdownEditor } from "./markdown-source";
export type { CreateMarkdownEditorOptions, MarkdownEditorController } from "./markdown-source";
import { MarkdownPreview } from "./markdown-preview";
import "./markdown-editor.css";

export type MarkdownEditorMode = "edit" | "preview" | "split";

export interface MarkdownEditorProps {
  /** Stable Entry/field identity. Changing it creates a fresh EditorView and history. */
  identity: MaybeSignal<string>;
  value: MaybeSignal<string>;
  /** Names the formatted view; the source is named by the element `labelledBy` points at. */
  label: string;
  labelledBy: string;
  required?: boolean;
  invalid?: ReadonlySignal<boolean>;
  /** Id of the text that says what is wrong. */
  describedBy?: ReadonlySignal<string | undefined>;
  /** A signal of the callback always reaches the newest handler. */
  onChange: MaybeSignal<(value: string) => void>;
  initialMode?: MarkdownEditorMode;
  theme?: MaybeSignal<ResolvedTheme>;
}

const actions: readonly {
  format: MarkdownFormat;
  label: string;
  icon: typeof BoldIcon;
}[] = [
  { format: "bold", label: "Bold", icon: BoldIcon },
  { format: "italic", label: "Italic", icon: ItalicIcon },
  { format: "code", label: "Inline code", icon: InlineCodeIcon },
  { format: "heading", label: "Heading", icon: HeadingIcon },
  { format: "link", label: "Link", icon: LinkIcon },
  { format: "quote", label: "Quote", icon: QuoteIcon },
  { format: "list", label: "List", icon: ListIcon },
];

const MODE_OPTIONS = [
  { value: "edit" as const, label: "Edit" },
  { value: "split" as const, label: "Split" },
  { value: "preview" as const, label: "Preview" },
];

interface SourceMountProps {
  value: ReadonlySignal<string>;
  theme: ReadonlySignal<ResolvedTheme>;
  labelId: string;
  required: boolean;
  invalid?: ReadonlySignal<boolean>;
  describedBy?: ReadonlySignal<string | undefined>;
  /** Receives the live controller while this identity's editor exists. */
  attach(controller: MarkdownEditorController | null): void;
  onChange(value: string): void;
}

/**
 * One CodeMirror lifetime. The module is imported late, on activation, so a
 * visit that is left before it arrives creates nothing; otherwise the editor is
 * created exactly once and destroyed exactly once, with the scope.
 */
function SourceMount({ value, theme, labelId, required, invalid, describedBy, attach, onChange }: SourceMountProps) {
  const scope = getScope();
  const parent: Ref<HTMLDivElement> = { current: null };
  let controller: MarkdownEditorController | null = null;
  scope.onCleanup(() => {
    if (!controller) return;
    attach(null);
    controller.destroy();
    controller = null;
  });
  scope.onActivate(() => {
    void import("./markdown-source").then(({ createMarkdownEditor }) => {
      if (scope.abortSignal.aborted || !parent.current) return;
      controller = createMarkdownEditor({ parent: parent.current, value: value.value, labelledBy: labelId, required, invalid: invalid?.value, describedBy: describedBy?.value, theme: theme.value, onChange });
      attach(controller);
    });
  });
  scope.effect(() => {
    const next = value.value;
    controller?.setValue(next);
  });
  scope.effect(() => {
    const next = theme.value;
    controller?.setTheme(next);
  });
  scope.effect(() => {
    const wrong = invalid?.value ?? false, described = describedBy?.value;
    controller?.setInvalid(wrong, described);
  });
  return <div class="sg-content-markdown-editor__mount" ref={parent} />;
}

export function MarkdownEditor({
  identity,
  value: suppliedValue,
  label,
  labelledBy,
  required = false,
  invalid,
  describedBy,
  onChange,
  initialMode = "split",
  theme: suppliedTheme,
}: MarkdownEditorProps) {
  const scope = getScope();
  const theme = suppliedTheme === undefined ? resolvedThemeSignal(scope) : toSignal(suppliedTheme);
  const value = toSignal(suppliedValue);
  const identitySignal = toSignal(identity);
  const mode = signal<MarkdownEditorMode>(initialMode);
  let controller: MarkdownEditorController | null = null;

  const runFormat = (format: MarkdownFormat): void => {
    if (controller) applyMarkdownFormat(controller.view, format);
  };

  return (
    <section class="sg-content-markdown-editor" data-mode={mode} data-invalid={invalid}>
      <div class="sg-content-markdown-editor__frame">
        <div class="sg-content-markdown-editor__toolbar" role="toolbar" aria-label="Format Markdown">
          {actions.map(({ format, label: actionLabel, icon: Icon }) => (
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              aria-label={actionLabel}
              title={actionLabel}
              // Preview hides the source, so a formatting edit would land where
              // the author cannot see it happen.
              disabled={computed(() => mode.value === "preview")}
              on:pointerdown={(event) => event.preventDefault()}
              on:click={() => runFormat(format)}
            >
              <Icon size="sm" />
            </Button>
          ))}
          <span class="sg-content-markdown-editor__toolbar-gap" />
          <SegmentedControl<MarkdownEditorMode>
            label="Markdown view"
            mode="pressed"
            size="sm"
            value={mode}
            options={MODE_OPTIONS}
            onChange={(next) => { mode.value = next; }}
          />
        </div>
        <div class="sg-content-markdown-editor__workspace">
          <div class="sg-content-markdown-editor__source" hidden={computed(() => mode.value === "preview")}>
            {/* One editor/history lifetime belongs to exactly one Entry/field identity. */}
            <Keyed value={identitySignal} by={(id) => id}>{() => (
              <SourceMount
                value={value}
                theme={theme}
                labelId={labelledBy}
                required={required}
                invalid={invalid}
                describedBy={describedBy}
                attach={(next) => { controller = next; }}
                onChange={(next) => read(onChange)(next)}
              />
            )}</Keyed>
          </div>
          <Show when={computed(() => mode.value !== "edit")}>{() => (
            <div class="sg-content-markdown-editor__preview" role="group" aria-label={`${label} formatted preview`}>
              <MarkdownPreview markdown={value} theme={theme} />
            </div>
          )}</Show>
        </div>
      </div>
    </section>
  );
}
