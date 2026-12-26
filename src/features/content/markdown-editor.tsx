import { computed, getScope, Show, signal, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../components/icons/line-icon";
import { read, toSignal, type MaybeSignal } from "../../components/reactive";
import { Button, SegmentedControl } from "../../components/ui";
import { Keyed } from "../../runtime";
import type { ResolvedTheme } from "../../theme/theme";
import { resolvedThemeSignal } from "../../theme/use-resolved-theme";
import { loadMarkdownSource } from "./load-markdown-source";
// Types only: the source editor is loaded when a field needs it.
import type { MarkdownFormat } from "./markdown-formatting";
import type { MarkdownEditorController } from "./markdown-source";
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
  icon: LineIconName;
}[] = [
  { format: "bold", label: "Bold", icon: "bold" },
  { format: "italic", label: "Italic", icon: "italic" },
  { format: "code", label: "Inline code", icon: "code" },
  { format: "heading", label: "Heading", icon: "heading" },
  { format: "link", label: "Link", icon: "link" },
  { format: "quote", label: "Quote", icon: "quote" },
  { format: "list", label: "List", icon: "list" },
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
 * created exactly once and destroyed exactly once, with the scope. Until then
 * the text itself stands in its place.
 */
function SourceMount({ value, theme, labelId, required, invalid, describedBy, attach, onChange }: SourceMountProps) {
  const scope = getScope();
  const parent: Ref<HTMLDivElement> = { current: null };
  const state = signal<"loading" | "ready" | "failed">("loading");
  let controller: MarkdownEditorController | null = null;
  scope.onCleanup(() => {
    if (!controller) return;
    attach(null);
    controller.destroy();
    controller = null;
  });
  scope.onActivate(() => {
    loadMarkdownSource().then(({ createMarkdownEditor }) => {
      if (scope.abortSignal.aborted || !parent.current) return;
      controller = createMarkdownEditor({ parent: parent.current, value: value.value, labelledBy: labelId, required, invalid: invalid?.value, describedBy: describedBy?.value, theme: theme.value, onChange });
      state.value = "ready";
      attach(controller);
    }).catch(() => { if (!scope.abortSignal.aborted) state.value = "failed"; });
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
  return <>
    <Show when={computed(() => state.value === "failed")}>{() => (
      <div class="sg-content-markdown-editor__failed" role="alert">
        <p>The editor for this text did not load. Check your connection, then reload the page. What you typed is kept.</p>
        <Button size="sm" on:click={() => window.location.reload()}>Reload the page</Button>
      </div>
    )}</Show>
    <Show when={computed(() => state.value !== "ready")}>{() => <div class="sg-content-markdown-editor__waiting">{value}</div>}</Show>
    <div class="sg-content-markdown-editor__mount" ref={parent} />
  </>;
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
  const controller = signal<MarkdownEditorController | null>(null);

  return (
    <section class="sg-content-markdown-editor" data-mode={mode} data-invalid={invalid}>
      <div class="sg-content-markdown-editor__frame">
        <div class="sg-content-markdown-editor__toolbar" role="toolbar" aria-label="Format Markdown">
          {actions.map(({ format, label: actionLabel, icon }) => (
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              aria-label={actionLabel}
              title={actionLabel}
              // Preview hides the source, so a formatting edit would land where
              // the author cannot see it happen.
              disabled={computed(() => mode.value === "preview" || controller.value === null)}
              on:pointerdown={(event) => event.preventDefault()}
              on:click={() => controller.value?.format(format)}
            >
              <LineIcon name={icon} size={15} />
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
                attach={(next) => { controller.value = next; }}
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
