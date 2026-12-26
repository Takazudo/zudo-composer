import { computed, For, getScope, Show, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { memo } from "../../../components/reactive";
import { IconButton } from "../../frame/controls";
import { DraftDot } from "../draft-dot";
import { pageIcon } from "../page-tree";
import { selects } from "../select-link";
import type { StudioState } from "../studio-state";
import { BranchChip } from "./branch-chip";
import { shownPart } from "./map-camera";
import { bindMapGestures, ZOOM_STEP } from "./map-gestures";
import { trailTo, type MapNode } from "./map-layout";
import type { MapState } from "./map-state";
import { markLabel } from "./marks";

const DOT_GAP = 18;

/** The pages as a tree to look around in: drag it, scroll it, zoom it, and select a page to open it. */
export function MapStage({ studio }: { studio: StudioState }): Child {
  const { map } = studio;
  const { layout, camera, rest } = map;
  const stage: Ref<HTMLDivElement> = { current: null };
  const surface: Ref<HTMLDivElement> = { current: null };
  const dragging = signal(false);
  const nodes = computed(() => layout.value.nodes);
  const lines = computed(() => layout.value.lines);
  const trail = computed(() => (map.current.value === null ? "" : trailTo(layout.value, map.current.value)));
  // The dots belong to the map: they move and grow with it, and lie on the view's own grid while the map is fitted.
  const dots = computed(() => {
    const { x, y, zoom } = camera.value;
    const grown = zoom / rest.value.zoom;
    let gap = DOT_GAP * grown;
    while (gap < DOT_GAP * .67) gap *= 2;
    return `background-size:${gap}px ${gap}px;background-position:${x - rest.value.x * grown}px ${y - rest.value.y * grown}px`;
  });
  const scope = getScope();
  scope.effect(() => map.settle(layout.value));
  scope.onActivate(() => {
    const root = stage.current!;
    const measure = () => map.resize({ width: root.clientWidth, height: root.clientHeight });
    measure();
    map.reveal(map.current.value);
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    const release = bindMapGestures({ stage: root, surface: surface.current!, map, onDragging: (value) => { dragging.value = value; } });
    return () => { observer.disconnect(); release(); };
  });
  // Tab reaches pages outside the view; the map moves to the one that takes the focus.
  const onFocus = (event: FocusEvent) => {
    const page = (event.target as Element).closest<HTMLElement>("[data-page]");
    if (page && (event.target as Element).matches(":focus-visible")) map.reveal(page.dataset.page!);
  };
  // From a page the arrow keys go along the tree: to its parent, into its branch, up and down its column.
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const node = layout.value.node((event.target as Element).closest<HTMLElement>("[data-page]")?.dataset.page ?? "");
    if (!node) return;
    const column = nodes.value.filter((other) => other.x === node.x).sort((left, right) => left.y - right.y);
    const at = column.indexOf(node);
    const next = event.key === "ArrowLeft" ? node.parent : event.key === "ArrowRight" ? nodes.value.find((other) => other.parent === node.path)?.path
      : event.key === "ArrowUp" ? column[at - 1]?.path : event.key === "ArrowDown" ? column[at + 1]?.path : undefined;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    if (next) surface.current!.querySelector<HTMLElement>(`[data-page="${CSS.escape(next)}"] .cms-map-node`)?.focus();
  };
  return (
    <div ref={stage} class="cms-map-stage">
      <div ref={surface} class={computed(() => (dragging.value ? "cms-map cms-map--dragging" : "cms-map"))} style={dots} tabindex={0} role="group"
        aria-label="Map of pages. Drag, scroll or use the arrow keys to move it. Press plus or minus to zoom, 0 to fit it to the view."
        on:focusin={onFocus} on:keydown={onKey}>
        <div class="cms-map__world" style={computed(() => `width:${layout.value.width}px;height:${layout.value.height}px;transform:translate(${camera.value.x}px, ${camera.value.y}px) scale(${camera.value.zoom})`)}>
          <svg class="cms-map__lines" width={computed(() => layout.value.width)} height={computed(() => layout.value.height)} aria-hidden="true">
            <For each={lines} by={(line) => line.path}>{(line) => <path d={computed(() => line.value.d)} />}</For>
            <path class="cms-map__trail" d={trail} />
          </svg>
          <ul aria-label="Pages">
            <For each={nodes} by={(node) => node.path}>{(node) => <MapPage studio={studio} node={node} />}</For>
          </ul>
        </div>
      </div>
      <BranchChip studio={studio} />
      <Show when={computed(() => map.minimap.value && map.partly.value)}>{() => <Minimap map={map} />}</Show>
      <div class="cms-zoom" role="group" aria-label="Zoom">
        <IconButton icon="minus" label="Zoom out" onClick={() => map.zoom(ZOOM_STEP.out)} />
        <button type="button" class="cms-zoom__percent" title="Fit to view" on:click={() => map.fit()}>{computed(() => `${Math.round(camera.value.zoom * 100)}%`)}<span class="cms-sr-only">, fit to view</span></button>
        <IconButton icon="plus" label="Zoom in" onClick={() => map.zoom(ZOOM_STEP.in)} />
        <IconButton icon="maximize" label="Fit to view" onClick={() => map.fit()} />
      </div>
    </div>
  );
}

function MapPage({ studio, node }: { studio: StudioState; node: ReadonlySignal<MapNode> }): Child {
  const { map, site } = studio;
  const { path, parent } = node.value;
  const page = computed(() => site.index.value?.page(path));
  const title = computed(() => page.value?.title ?? path);
  const address = computed(() => page.value?.address ?? path);
  const folded = computed(() => node.value.hidden > 0);
  const marks = memo(() => (page.value ? map.notes.marksOn(page.value) : []));
  const drafted = computed(() => site.index.value?.draftPages.has(path) ?? false);
  const looks = computed(() => ["cms-map-page", map.current.value === path && "cms-map-page--selected", folded.value && "cms-map-page--folded",
    map.lit.value !== null && !map.lit.value.has(path) && "cms-map-page--dim"].filter(Boolean).join(" "));
  const foldLabel = computed(() => (folded.value ? `Show the ${node.value.hidden === 1 ? "page" : `${node.value.hidden} pages`} under ${title.value}` : `Fold the pages under ${title.value}`));
  return (
    <li class={looks} data-page={path} style={computed(() => `left:${node.value.x}px;top:${node.value.y}px;width:${node.value.width}px`)}>
      <a class="cms-map-node cms-act" href={computed(() => studio.hrefForPage(path))} draggable={false} title={computed(() => `${title.value}  ${address.value}`)}
        aria-current={computed(() => (studio.page.value?.pathname === path ? "page" as const : undefined))}
        on:click={selects(() => studio.openPage(path, map.details.value ? { view: "map" } : {}))}>
        <LineIcon size={18} name={computed(() => (page.value ? pageIcon(page.value) : "file"))} />
        <span><b>{title}</b><code>{address}</code></span>
        <Show when={drafted}>{() => <DraftDot studio={studio} />}</Show>
      </a>
      <Show when={computed(() => marks.value.length > 0)}>{() => (
        <span class="cms-map-page__marks"><For each={marks} by={(color) => color}>{(color) => {
          const label = computed(() => markLabel(map.notes.marks.value, color.value));
          return <i class="cms-mark" data-color={color.value} role="img" aria-label={label} title={label} />;
        }}</For></span>
      )}</Show>
      <Show when={computed(() => parent !== null && (page.value?.children.length ?? 0) > 0)}>{() => (
        <button type="button" class="cms-map-fold" aria-expanded={computed(() => !folded.value)} aria-label={foldLabel} title={foldLabel} on:click={() => map.toggleFold(path)}>
          <LineIcon size={12} name={computed(() => (folded.value ? "plus" as const : "minus" as const))} />{computed(() => (folded.value ? String(node.value.hidden) : ""))}
        </button>
      )}</Show>
    </li>
  );
}

const MINIMAP_EDGE = 32;
const MINIMAP_SIZE = { width: 190, height: 132 } as const;

/** The whole map in small, with the part in the view outlined. A press or a drag on it goes there. */
function Minimap({ map }: { map: MapState }): Child {
  const { layout, camera, view } = map;
  const drawing: Ref<SVGSVGElement> = { current: null };
  const drawn = computed(() => {
    const width = layout.value.width + 2 * MINIMAP_EDGE, height = layout.value.height + 2 * MINIMAP_EDGE;
    const scale = Math.min(MINIMAP_SIZE.width / width, MINIMAP_SIZE.height / height);
    return { width, height, scale };
  });
  const part = computed(() => {
    const { x, y, width, height } = shownPart(camera.value, view.value);
    const left = Math.max(x, -MINIMAP_EDGE + 4), top = Math.max(y, -MINIMAP_EDGE + 4);
    return { left, top, width: Math.max(0, Math.min(x + width, layout.value.width + MINIMAP_EDGE - 4) - left), height: Math.max(0, Math.min(y + height, layout.value.height + MINIMAP_EDGE - 4) - top) };
  });
  const goTo = (event: PointerEvent) => {
    const matrix = drawing.current?.getScreenCTM()?.inverse();
    if (!matrix) return;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    map.centre({ x, y });
  };
  return (
    <div class="cms-minimap" aria-hidden="true" title="Drag to move the map">
      <svg ref={drawing} width={computed(() => Math.round(drawn.value.width * drawn.value.scale))} height={computed(() => Math.round(drawn.value.height * drawn.value.scale))}
        viewBox={computed(() => `${-MINIMAP_EDGE} ${-MINIMAP_EDGE} ${drawn.value.width} ${drawn.value.height}`)}
        on:pointerdown={(event) => { event.preventDefault(); drawing.current?.setPointerCapture(event.pointerId); goTo(event); }}
        on:pointermove={(event) => { if (event.buttons > 0) goTo(event); }}>
        <For each={computed(() => layout.value.nodes)} by={(node) => node.path}>{(node) => (
          <rect class={computed(() => (map.current.value === node.value.path ? "cms-minimap__page cms-minimap__page--selected" : "cms-minimap__page"))} rx="8"
            x={computed(() => node.value.x)} y={computed(() => node.value.y)} width={computed(() => node.value.width)} height={computed(() => node.value.height)} />
        )}</For>
        <rect class="cms-minimap__view" rx="8" x={computed(() => part.value.left)} y={computed(() => part.value.top)} width={computed(() => part.value.width)} height={computed(() => part.value.height)} />
      </svg>
    </div>
  );
}
