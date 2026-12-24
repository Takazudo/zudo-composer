import { computed, signal, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { Button, Field, Select } from "../../components/ui";
import { moveType, typeIcon } from "./type-list";
import type { StudioState } from "./studio-state";
import { dealVisible } from "./type-order";

/** Sorting and resetting the author's own order of Content types. */
export function TypeOrderDialog({ studio, onClose }: { studio: StudioState; onClose: () => void }): Child {
  const visible = studio.typesOf(studio.typeKind.value);
  const filtered = visible.length < studio.types.value.length;
  const finish = (kept: boolean, message: string) => {
    onClose();
    studio.frame.notify(kept ? message : "Browser storage is unavailable. Order kept in this session.");
  };
  return (
    <Dialog open class="cms-ui" title="Sidebar order" onClose={onClose}>
      <div class="cms-guide">
        <p>Drag a grip or select it to move a content type. Use <kbd>⌥</kbd> with ↑ or ↓ on a focused row. Your order is saved in this browser.</p>
        {filtered ? <p>Sorting only moves the filtered rows. Reset restores the full list.</p> : null}
      </div>
      <button type="button" class="cms-result" disabled={visible.length < 2} on:click={() => {
        const sorted = [...visible].sort((left, right) => left.name.localeCompare(right.name)).map((type) => type.key);
        finish(studio.order.save(dealVisible(studio.types.value.map((type) => type.key), sorted)), "Sorted by name");
      }}><LineIcon name="list" size={17} />Sort visible types by name<span>{visible.length}</span></button>
      <button type="button" class="cms-result" disabled={studio.order.keys.value.length === 0} on:click={() => finish(studio.order.reset(), "Default sidebar order restored")}>
        <LineIcon name="rotate-ccw" size={17} />Restore default order
      </button>
    </Dialog>
  );
}

/** Where one Content type goes, for anyone who would rather not drag. */
export function MoveTypeDialog({ studio, type, onClose }: { studio: StudioState; type: string; onClose: () => void }): Child {
  const visible = studio.typesOf(studio.typeKind.value);
  const at = visible.findIndex((candidate) => candidate.key === type);
  const moving = visible[at];
  const position = signal(String(at));
  if (!moving) return null;
  const move = (to: number) => { onClose(); moveType(studio, type, to); };
  const steps = [["Top", 0], ["Up", at - 1], ["Down", at + 1], ["Bottom", visible.length - 1]] as const;
  return (
    <Dialog open class="cms-ui" title="Move content type" onClose={onClose} footer={<>
      <Button on:click={onClose}>Cancel</Button>
      <Button variant="primary" disabled={computed(() => position.value === String(at))} on:click={() => move(Number(position.value))}>Move</Button>
    </>}>
      <div class="cms-move-box">
        <h3><LineIcon name={typeIcon(moving)} size={17} />{moving.name}</h3>
        <p>{visible.length === studio.types.value.length ? "This order is saved in your browser." : "Only matching content types will move. Other rows keep their positions."}</p>
        <Field label="Position">{(field) => (
          <Select field={field} modelValue={position}>{visible.map((candidate, index) => <option key={candidate.key} value={String(index)}>{`${index + 1} · ${candidate.name}`}</option>)}</Select>
        )}</Field>
        <div class="cms-move-shortcuts">
          {steps.map(([label, to]) => <Button key={label} disabled={to < 0 || to === at || to >= visible.length} on:click={() => move(to)}>{label}</Button>)}
        </div>
      </div>
    </Dialog>
  );
}
