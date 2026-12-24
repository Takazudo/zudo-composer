import { computed, For, signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { moveVisible, readOrder, reconcileOrder, saveOrder } from "../../app/model-order";
import { CollectionIcon, DragGripIcon, SearchIcon, SingleIcon } from "../../components/icons";
import { Rebuild } from "../../components/rebuild";
import { Button, CountBadge, Input, Select, SegmentedControl } from "../../components/ui";
import type { ContentAuthoringState } from "./controller";
import "./personal-model-list.css";

type Filter = "all" | "collection" | "single";
export function PersonalModelList({ state, project, fixed, open }: {
  state: ReadonlySignal<ContentAuthoringState>;
  project: string;
  fixed?: ReadonlySignal<ReadonlyMap<string, string>>;
  open(id: string): void;
}) {
  const key = { project, profile: "local-browser", provider: state.value.providerId };
  const query = signal("");
  const filter = signal<Filter>("all");
  const message = signal("");
  const preferred = signal<readonly string[] | null>(null);
  const models = computed(() => new Map(state.value.models.map(model => [model.id, model])));
  const order = computed(() => {
    const schema = [...models.value.keys()];
    return preferred.value === null ? readOrder(key, schema) : reconcileOrder(schema, preferred.value);
  });
  const kind = (id: string) => fixed?.value.has(id) && state.value.entryCounts[id] === 1
    ? "single" : models.value.get(id)?.kind;
  const tally = (wanted: Filter) => computed(() => order.value.filter(id => wanted === "all" || kind(id) === wanted).length);
  const count = (id: string) => state.value.entryCounts?.[id];
  const visible = computed(() => order.value.filter(id => {
    const model = models.value.get(id)!;
    return (filter.value === "all" || filter.value === kind(id)) &&
      (model.name + " " + id).toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase());
  }));
  let drag: { id: string; ids: readonly string[] } | null = null;
  function persist(ids: readonly string[] | null, status: string) {
    preferred.value = ids ?? [];
    message.value = saveOrder(key, ids) ? status : status + " Browser storage unavailable.";
  }
  function move(id: string, index: number) {
    const next = moveVisible(order.value, visible.value, id, index);
    if (next !== order.value) persist(next, models.value.get(id)!.name + " moved to position " + (index + 1));
  }
  return <section class="personal-models" aria-label="Content types">
    <div class="personal-models__head"><h2>Content types</h2><CountBadge count={tally("all")} /></div>
    <Input class="personal-models__search" icon={SearchIcon} aria-label="Filter content types" modelValue={query} type="search" placeholder="Filter content types…" />
    <SegmentedControl<Filter> label="Content type kind" size="sm" value={filter} onChange={value => { filter.value = value; }}
      options={[{value:"all",label:<><span>All</span> <CountBadge count={tally("all")} /></>},
        {value:"collection",label:<><span>Lists</span> <CountBadge count={tally("collection")} /></>},
        {value:"single",label:<><span>Singles</span> <CountBadge count={tally("single")} /></>}]} />
    <div class="personal-models__rows"><For each={visible} by={id => id}>{item => {
      const id = item.value;
      const model = computed(() => models.value.get(id));
      const label = computed(() => model.value?.name ?? id);
      const single = computed(() => kind(id) === "single");
      return <div class="personal-model" data-model={id}
        on:dragover={event => { if (drag) event.preventDefault(); }}
        on:drop={event => {
          event.preventDefault();
          if (drag?.ids === visible.value) move(drag.id, visible.value.indexOf(id));
          drag = null;
        }}>
        <button type="button" draggable="true" aria-label={computed(() => "Move " + label.value)}
          on:dragstart={event => { drag = { id, ids: visible.value }; event.dataTransfer?.setData("text/plain", id); }}
          on:dragend={() => { drag = null; }}
          on:keydown={event => {
            if (event.key === "Escape") drag = null;
            if (!event.altKey || event.isComposing || !["ArrowUp","ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            const grip = event.currentTarget;
            move(id, visible.value.indexOf(id) + (event.key === "ArrowUp" ? -1 : 1));
            queueMicrotask(() => grip.focus());
          }}><DragGripIcon size="sm" /></button>
        <button type="button" class="personal-model__open" title={label} aria-pressed={computed(() => state.value.model?.id === id)} on:click={() => open(id)}>
          <Rebuild value={single}>{isSingle => isSingle ? <SingleIcon size="sm" /> : <CollectionIcon size="sm" />}</Rebuild>
          <span class="personal-model__name">{label}</span>
          <Rebuild value={single}>{isSingle => isSingle ? null : <span class="personal-model__count">{computed(() => count(id) ?? "")}</span>}</Rebuild>
        </button>
        <Rebuild value={visible}>{ids => !ids.includes(id) ? null :
          <Select class="personal-model__position" size="sm" aria-label={computed(() => "Position of " + label.value)} modelValue={signal(String(ids.indexOf(id)))}
            on:change={event => move(id, Number(event.currentTarget.value))}>
            {ids.map((_, i) => <option value={String(i)}>{i + 1}</option>)}
          </Select>
        }</Rebuild>
      </div>;
    }}</For></div>
    <p role="status">{computed(() => visible.value.length ? message.value : "No matching content types")}</p>
    <Button variant="ghost" size="sm" on:click={() => persist(null, "Content type order reset")}>Reset order</Button>
  </section>;
}
