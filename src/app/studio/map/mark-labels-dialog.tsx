import { signal, type Child, type Signal } from "@takazudo/zfb/zudo-react";
import { Dialog } from "../../../components/overlay";
import { Button, Field, Input } from "../../../components/ui";
import type { StudioState } from "../studio-state";
import type { MarkColor } from "./marks";

/** What each color says about a page. */
export function MarkLabelsDialog({ studio, onClose }: { studio: StudioState; onClose: () => void }): Child {
  const { notes } = studio.map;
  const labels = notes.marks.value.legend.map(({ color, label }): [MarkColor, Signal<string>] => [color, signal(label)]);
  const save = () => {
    notes.renameMarks(Object.fromEntries(labels.map(([color, label]) => [color, label.value])));
    onClose();
    studio.frame.notify("Mark labels saved in this browser");
  };
  return (
    <Dialog open class="cms-ui" title="Mark labels" lightDismiss={false} onClose={onClose} footer={<>
      <Button on:click={onClose}>Cancel</Button>
      <Button variant="primary" on:click={save}>Save labels</Button>
    </>}>
      <p>Marks help a review: put them on pages under “Page details”. They stay in this browser.</p>
      <div class="cms-dialog-form">
        {labels.map(([color, label]) => (
          <Field key={color} label={<span class="cms-mark-name"><i class="cms-mark" data-color={color} />{`${color[0]!.toUpperCase()}${color.slice(1)}`}</span>}>{(field) => <Input field={field} modelValue={label} autocomplete="off" maxlength={60} />}</Field>
        ))}
      </div>
    </Dialog>
  );
}
