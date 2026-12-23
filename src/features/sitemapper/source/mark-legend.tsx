import { signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { Dialog } from "../../../components/overlay";
import { Rebuild } from "../../../components/rebuild";
import { derive } from "../../../components/reactive";
import { Button, Field, Input } from "../../../components/ui";
import { markCounts, MARK_COLORS, type MarkColor, type MarkState } from "./marks";

export interface MarkLegendProps {
  marks: ReadonlySignal<MarkState>;
  /** The color whose pages the map highlights, or null for none. */
  filter: ReadonlySignal<MarkColor | null>;
  onFilter: (color: MarkColor | null) => void;
  onRename: (color: MarkColor, label: string) => void;
}

/** The mark legend with page counts; pressing a mark highlights its pages on the map. */
export function MarkLegend({ marks, filter, onFilter, onRename }: MarkLegendProps): Child {
  const editing = signal(false);
  const view = derive(() => [marks.value, filter.value] as const, (state, active) => ({ state, active, counts: markCounts(state) }));
  return <div class="cms-source-legend" role="group" aria-label="Marks">
    <Rebuild value={view}>{({ state, active, counts }) => <>{state.legend.map((mark) =>
      <button type="button" class="cms-source-mark-chip" data-color={mark.color} aria-pressed={String(active === mark.color)}
        aria-label={`${mark.label}, ${counts[mark.color]} ${counts[mark.color] === 1 ? "page" : "pages"}`}
        title={active === mark.color ? "Show every page" : `Highlight pages marked ${mark.label}`}
        on:click={() => onFilter(active === mark.color ? null : mark.color)}>
        <span class="cms-source-mark-dot" data-color={mark.color} />{mark.label}<span class="cms-source-mark-chip__count">{counts[mark.color]}</span>
      </button>)}</>}</Rebuild>
    <Button size="xs" variant="ghost" on:click={() => { editing.value = true; }}>Edit labels…</Button>
    <Rebuild value={editing}>{(open) => open ? <MarkLabelsDialog marks={marks.value} onClose={() => { editing.value = false; }}
      onSave={(labels) => { for (const color of MARK_COLORS) if (labels[color] !== undefined) onRename(color, labels[color]!); editing.value = false; }} /> : null}</Rebuild>
  </div>;
}

function MarkLabelsDialog({ marks, onSave, onClose }: { marks: MarkState; onSave: (labels: Partial<Record<MarkColor, string>>) => void; onClose: () => void }): Child {
  const values = Object.fromEntries(marks.legend.map((mark) => [mark.color, signal(mark.label)])) as Record<MarkColor, ReturnType<typeof signal<string>>>;
  return <Dialog open title="Mark labels" onClose={onClose} dismissOnBackdrop={false} footer={<>
    <Button on:click={onClose}>Cancel</Button>
    <Button variant="primary" on:click={() => onSave(Object.fromEntries(MARK_COLORS.map((color) => [color, values[color].value])))}>Save labels</Button>
  </>}>
    <p class="cms-source-changes__lead">Say what each color means for this sitemap. Empty labels keep their current text.</p>
    <div class="cms-source-changes__form">
      {marks.legend.map((mark) => <Field label={<><span class="cms-source-mark-dot" data-color={mark.color} /> {mark.color}</>}>
        {(control) => <Input field={control} modelValue={values[mark.color]} autocomplete="off" maxlength={60} />}
      </Field>)}
    </div>
  </Dialog>;
}
