import { computed, For, getScope, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { CollectionIcon, ComposerIcon, FileIcon, FolderIcon, HomeIcon, MappingIcon, MinusIcon, PlusIcon, WarningIcon } from "../../../components/icons";
import type { IconComponent } from "../../../components/icons";
import { Rebuild } from "../../../components/rebuild";
import { Button } from "../../../components/ui";
import type { SitemapDocument } from "../../../sitemapper/model/types";
import { clampMapZoom, fitMapZoom, layoutSourceMap, type MapNodeKind } from "./map-layout";
import { findPage } from "./structure-tools";
import { markLabel, type MarkState } from "./marks";

export interface SourceMapSource {
  readonly kind: "composition" | "mapping";
  readonly name: string;
}

export interface SourceMapProps {
  document: ReadonlySignal<SitemapDocument>;
  routes: ReadonlySignal<ReadonlyMap<string, string>>;
  sources: ReadonlySignal<ReadonlyMap<string, SourceMapSource>>;
  /** Mapping-expanded entries per page id; such a page is one stacked collection node. */
  collections: ReadonlySignal<ReadonlyMap<string, number>>;
  selectedId: ReadonlySignal<string | null>;
  /** Pages that match the current search; others are dimmed while it is non-empty. */
  matches?: ReadonlySignal<ReadonlySet<string> | null>;
  onSelect: (id: string) => void;
  /** Receives the view actions while the map is mounted, and null when it leaves. */
  onControls?: (controls: MapControls | null) => void;
  /** Review marks drawn as dots on each node. */
  marks?: ReadonlySignal<MarkState>;
  /** Extra controls at the end of the map toolbar. */
  toolbarEnd?: Child;
}

export interface MapControls {
  fit(): void;
  reveal(id: string): void;
}

export const MAP_NODE_ICONS: Record<MapNodeKind, IconComponent> = {
  home: HomeIcon, branch: FolderIcon, page: FileIcon, collection: CollectionIcon, unassigned: WarningIcon,
};

const KIND_LABELS: Record<MapNodeKind, string> = {
  home: "Home page", branch: "Section", page: "Page", collection: "Collection", unassigned: "Unassigned page",
};

const MINIMAP_WIDTH = 168;
const MINIMAP_HEIGHT = 112;

/**
 * Read-only map of a source-owned sitemap: automatic layout, zoom, fit and a
 * minimap. Selection is reported to the host; nothing here edits the sitemap.
 */
export function SourceMap(props: SourceMapProps): Child {
  const { document, routes, sources, collections, selectedId, matches, onSelect, onControls, marks, toolbarEnd } = props;
  const scope = getScope();
  const scrollRef: Ref<HTMLDivElement> = { current: null };
  const zoom = signal(1);
  const view = signal({ left: 0, top: 0, width: 0, height: 0 });
  const layout = computed(() => layoutSourceMap(document.value, collections.value));
  const minimapScale = computed(() => {
    const current = layout.value;
    if (!current.width || !current.height) return 0;
    return Math.min(MINIMAP_WIDTH / current.width, MINIMAP_HEIGHT / current.height);
  });

  const readView = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    view.value = { left: scroller.scrollLeft, top: scroller.scrollTop, width: scroller.clientWidth, height: scroller.clientHeight };
  };
  const setZoom = (next: number, anchor?: { x: number; y: number }) => {
    const scroller = scrollRef.current;
    const previous = zoom.value;
    const value = clampMapZoom(next);
    if (value === previous) return;
    const point = anchor ?? (scroller ? { x: scroller.clientWidth / 2, y: scroller.clientHeight / 2 } : { x: 0, y: 0 });
    const contentX = scroller ? (scroller.scrollLeft + point.x) / previous : 0;
    const contentY = scroller ? (scroller.scrollTop + point.y) / previous : 0;
    zoom.value = value;
    requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (!element) return;
      element.scrollLeft = Math.max(0, contentX * value - point.x);
      element.scrollTop = Math.max(0, contentY * value - point.y);
      readView();
    });
  };
  const fit = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    zoom.value = fitMapZoom(scroller.clientWidth, scroller.clientHeight, layout.value);
    requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (!element) return;
      element.scrollLeft = 0;
      element.scrollTop = 0;
      readView();
    });
  };
  const reveal = (id: string) => {
    const scroller = scrollRef.current;
    const box = layout.value.nodes.find((node) => node.id === id);
    if (!scroller || !box) return;
    const scale = zoom.value;
    const left = box.x * scale;
    const top = box.y * scale;
    const right = (box.x + box.width) * scale;
    const bottom = (box.y + box.height) * scale;
    if (left < scroller.scrollLeft || right > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = Math.max(0, left - 24);
    if (top < scroller.scrollTop || bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 3);
    readView();
  };

  scope.onActivate(() => {
    const scroller = scrollRef.current;
    if (!scroller) return undefined;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(readView);
    observer?.observe(scroller);
    scroller.addEventListener("scroll", readView, { passive: true });
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = scroller.getBoundingClientRect();
      setZoom(zoom.value * (event.deltaY < 0 ? 1.1 : 1 / 1.1), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    scroller.addEventListener("wheel", wheel, { passive: false });
    onControls?.({ fit, reveal });
    // A large site opens fitted; a small one opens at full size.
    const frame = requestAnimationFrame(() => {
      readView();
      const current = layout.value;
      if (current.width > scroller.clientWidth || current.height > scroller.clientHeight) fit();
      const selected = selectedId.value;
      if (selected) requestAnimationFrame(() => reveal(selected));
    });
    return () => {
      onControls?.(null);
      cancelAnimationFrame(frame);
      observer?.disconnect();
      scroller.removeEventListener("scroll", readView);
      scroller.removeEventListener("wheel", wheel);
    };
  });

  const keys = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "+" || event.key === "=") setZoom(zoom.value * 1.2);
    else if (event.key === "-") setZoom(zoom.value / 1.2);
    else if (event.key === "0") setZoom(1);
    else return;
    event.preventDefault();
  };

  const jump = (event: PointerEvent) => {
    const svg = event.currentTarget as SVGSVGElement;
    const scroller = scrollRef.current;
    const scale = minimapScale.value;
    if (!scroller || !scale) return;
    const move = (pointer: PointerEvent) => {
      const rect = svg.getBoundingClientRect();
      const x = (pointer.clientX - rect.left) / scale * zoom.value;
      const y = (pointer.clientY - rect.top) / scale * zoom.value;
      scroller.scrollLeft = Math.max(0, x - scroller.clientWidth / 2);
      scroller.scrollTop = Math.max(0, y - scroller.clientHeight / 2);
      readView();
    };
    move(event);
    svg.setPointerCapture?.(event.pointerId);
    const follow = (pointer: PointerEvent) => { if (pointer.pointerId === event.pointerId) move(pointer); };
    const stop = () => { svg.removeEventListener("pointermove", follow); svg.removeEventListener("pointerup", stop); svg.removeEventListener("pointercancel", stop); };
    svg.addEventListener("pointermove", follow);
    svg.addEventListener("pointerup", stop);
    svg.addEventListener("pointercancel", stop);
  };

  return <div class="cms-source-map-view">
    <div class="cms-source-map-view__controls" role="toolbar" aria-label="Map view">
      <Button size="sm" variant="ghost" iconOnly aria-label="Zoom out" title="Zoom out (-)" on:click={() => setZoom(zoom.value / 1.2)}><MinusIcon size="sm" /></Button>
      <Button size="sm" variant="ghost" aria-label="Reset zoom to 100%" title="Reset zoom (0)" on:click={() => setZoom(1)}>
        <span class="cms-source-map-view__zoom" role="status">{computed(() => Math.round(zoom.value * 100) + "%")}</span>
      </Button>
      <Button size="sm" variant="ghost" iconOnly aria-label="Zoom in" title="Zoom in (+)" on:click={() => setZoom(zoom.value * 1.2)}><PlusIcon size="sm" /></Button>
      <Button size="sm" on:click={fit}>Fit</Button>
      <Button size="sm" disabled={computed(() => !selectedId.value)} on:click={() => { if (selectedId.value) reveal(selectedId.value); }}>Show selected</Button>
      {toolbarEnd ?? null}
    </div>
    <div ref={scrollRef} class="cms-source-map-view__scroll" tabindex={0} aria-label="Map canvas" on:keydown={keys}>
      <div class="cms-source-map-view__viewport" style={computed(() => ({
        width: `${layout.value.width * zoom.value}px`, height: `${layout.value.height * zoom.value}px`,
      }))}>
        <div class="cms-source-map-view__stage" style={computed(() => ({
          width: `${layout.value.width}px`, height: `${layout.value.height}px`, transform: `scale(${zoom.value})`,
        }))}>
          <svg class="cms-source-map-view__edges" aria-hidden="true" focusable="false"
            width={computed(() => layout.value.width)} height={computed(() => layout.value.height)}>
            <For each={computed(() => layout.value.edges)} by={(edge) => edge.id}>{(edge) => <path d={computed(() => edge.value.path)} />}</For>
          </svg>
          <ul class="cms-source-map-view__nodes" aria-label="Pages">
            <For each={computed(() => layout.value.nodes)} by={(box) => box.id}>{(box) => {
              const id = box.value.id;
              const page = computed(() => findPage(document.value, id));
              const entries = computed(() => collections.value.get(id) ?? 0);
              const source = computed(() => sources.value.get(id));
              const Icon = computed(() => MAP_NODE_ICONS[box.value.kind]);
              const pageMarks = computed(() => marks?.value.pages[id] ?? []);
              const markNames = computed(() => pageMarks.value.length && marks ? ", marked " + pageMarks.value.map((color) => markLabel(marks.value, color)).join(", ") : "");
              return <li class="cms-source-map-node" data-kind={computed(() => box.value.kind)}
                data-dimmed={computed(() => matches?.value && !matches.value.has(id) ? "true" : null)}
                style={computed(() => ({
                  left: `${box.value.x}px`, top: `${box.value.y}px`, width: `${box.value.width}px`, height: `${box.value.height}px`,
                }))}>
                <button type="button" class="cms-source-map-node__button"
                  aria-pressed={computed(() => String(selectedId.value === id))}
                  aria-label={computed(() => `${page.value?.title ?? id}, ${KIND_LABELS[box.value.kind]}, ${routes.value.get(id) ?? "/"}${entries.value ? `, ${entries.value} entries` : ""}${markNames.value}`)}
                  on:click={() => onSelect(id)}>
                  <span class="cms-source-map-node__title">
                    <Rebuild value={Icon}>{(Glyph) => <Glyph size="xs" />}</Rebuild>
                    <span>{computed(() => page.value?.title ?? id)}</span>
                  </span>
                  <code class="cms-source-map-node__route">{computed(() => routes.value.get(id) ?? "/")}</code>
                  <span class="cms-source-map-node__meta">
                    <Rebuild value={source}>{(current) => {
                      if (!current) return <span class="cms-source-map-node__warn">Unassigned</span>;
                      const Glyph = current.kind === "mapping" ? MappingIcon : ComposerIcon;
                      return <span class="cms-source-map-node__source"><Glyph size="xs" /><span>{current.name}</span></span>;
                    }}</Rebuild>
                    <Rebuild value={entries}>{(count) => count ? <span class="cms-source-map-node__count">{count} entries</span> : null}</Rebuild>
                    <Rebuild value={pageMarks}>{(list) => list.length ? <span class="cms-source-map-node__marks" aria-hidden="true">
                      {list.map((color) => <span class="cms-source-mark-dot" data-color={color} />)}</span> : null}</Rebuild>
                  </span>
                </button>
              </li>;
            }}</For>
          </ul>
        </div>
      </div>
    </div>
    <svg class="cms-source-map-view__minimap" role="img" aria-label="Minimap. Press to move the view."
      width={MINIMAP_WIDTH} height={MINIMAP_HEIGHT} on:pointerdown={jump}>
      <For each={computed(() => layout.value.nodes)} by={(box) => box.id}>{(box) => <rect
        data-selected={computed(() => selectedId.value === box.value.id ? "true" : null)}
        x={computed(() => box.value.x * minimapScale.value)} y={computed(() => box.value.y * minimapScale.value)}
        width={computed(() => Math.max(1, box.value.width * minimapScale.value))} height={computed(() => Math.max(1, box.value.height * minimapScale.value))} />}</For>
      <rect class="cms-source-map-view__minimap-view"
        x={computed(() => view.value.left / zoom.value * minimapScale.value)}
        y={computed(() => view.value.top / zoom.value * minimapScale.value)}
        width={computed(() => Math.min(MINIMAP_WIDTH, view.value.width / zoom.value * minimapScale.value))}
        height={computed(() => Math.min(MINIMAP_HEIGHT, view.value.height / zoom.value * minimapScale.value))} />
    </svg>
  </div>;
}
