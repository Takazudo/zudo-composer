import { computed, getScope, Show, signal, type Child, type ReadonlySignal, type Ref, type Signal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { memo } from "../../../components/reactive";
import { Button, SegmentedControl, type SegmentedOption } from "../../../components/ui";
import { Keyed } from "../../../runtime";
import { IconButton } from "../../frame/controls";
import type { ProductionProviderIntegration } from "../../provider-integration";
import { entryKey } from "../entry-refs";
import { placeBeside, windowSize, type FloatBox } from "../float-box";
import type { PreviewDevice, PreviewVersion, StudioState } from "../studio-state";
import { HostPageFrame } from "./host-page-frame";
import { LivePageFrame } from "./live-page-frame";
import { controlPreview } from "./preview-controller";
import { fitPreview, type PreviewPage } from "./preview-page";
import "./preview.css";

/** A page that takes longer than this has probably failed to load. */
const SLOW_MS = 12_000;

const DEVICES: readonly SegmentedOption<PreviewDevice>[] = [
  { value: "desktop", ariaLabel: "Desktop", icon: "monitor" },
  { value: "tablet", ariaLabel: "Tablet", icon: "tablet" },
  { value: "phone", ariaLabel: "Mobile", icon: "smartphone" },
];
const VERSIONS: readonly SegmentedOption<PreviewVersion>[] = [
  { value: "original", label: "Original", title: "Show the page without your drafts" },
  { value: "draft", label: "Draft", title: "Show edits including unsaved changes" },
];

export interface LivePreviewProps {
  studio: StudioState;
  integration: ProductionProviderIntegration;
  /** The editor's own window over a full-window preview. */
  float: Signal<FloatBox | null>;
  /** What stands in front of the page, which keeps its place behind it. */
  children?: Child;
}

/** The open page beside the lists, or over the whole window. */
export function LivePreview({ studio, integration, float, children }: LivePreviewProps): Child {
  const scope = getScope();
  const { frame } = studio;
  const stage: Ref<HTMLDivElement> = { current: null };
  const sheet: Ref<HTMLDivElement> = { current: null };
  const tag: Ref<HTMLDivElement> = { current: null };
  const shown = signal<PreviewPage | null>(null);
  const trouble = signal<string | null>(null);
  const { hostPages } = integration;
  const measured = signal({ width: 0, height: 0 });
  const fit = memo(() => fitPreview(measured.value, studio.device.value, frame.full.value));
  const { jump } = controlPreview(scope, {
    studio, shown, fit,
    stage: () => stage.current, sheet: () => sheet.current, tag: () => tag.current,
    onPick: (centre) => { if (frame.full.value) float.value = placeBeside(windowSize(), float.value, centre); },
    covered: () => {
      const box = float.value;
      const bottom = stage.current?.getBoundingClientRect().bottom ?? 0;
      return frame.full.value && studio.entryKey.value !== null && box?.narrow ? Math.max(0, bottom - box.y) / fit.value.scale : 0;
    },
  });
  scope.onActivate(() => {
    const element = stage.current!;
    const measure = () => { if (element.clientWidth && element.clientHeight) measured.value = { width: element.clientWidth, height: element.clientHeight }; };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  return (
    <section class="cms-viewer" aria-label="Preview">
      <Keyed value={frame.full} by={String}>{(full) => (full.value ? <FullBar studio={studio} /> : <SideBar studio={studio} jump={jump} />)}</Keyed>
      <div ref={stage} class="cms-stage">
        <div ref={sheet} class="cms-sheet" style={computed(() => {
          const { target, scale, width, height } = fit.value;
          return `width:${width}px;height:${height}px;--zc-page-width:${target}px;--zc-page-height:${Math.ceil(height / scale)}px;--zc-page-scale:${scale}`;
        })}>
          {hostPages ? <HostPageFrame studio={studio} source={hostPages} shown={shown} trouble={trouble} /> : <LivePageFrame studio={studio} integration={integration} shown={shown} />}
        </div>
        <div ref={tag} class="cms-hover-tag" aria-hidden="true" hidden><LineIcon name="pencil" size={13} /><span data-name /><span>·</span><span data-place /></div>
        <Show when={computed(() => shown.value !== null && trouble.value !== null)}>{() => <p class="cms-stage__trouble" role="status"><LineIcon name="circle-alert" size={16} /><span>{computed(() => trouble.value ?? "")}</span></p>}</Show>
        <StageNotice studio={studio} shown={shown} trouble={trouble} />
      </div>
      <Foot studio={studio} width={computed(() => fit.value.target)} />
      {children}
    </section>
  );
}

function Devices({ studio }: { studio: StudioState }): Child {
  return <SegmentedControl class="cms-seg--devices" label="Preview size" mode="pressed" options={DEVICES} value={studio.device} onChange={(device) => { studio.device.value = device; }} />;
}

function Versions({ studio }: { studio: StudioState }): Child {
  return <SegmentedControl class="cms-seg--versions" label="Preview version" mode="pressed" options={VERSIONS} value={studio.version} onChange={(version) => { studio.version.value = version; }} />;
}

function SideBar({ studio, jump }: { studio: StudioState; jump: () => void }): Child {
  const name = computed(() => studio.page.value?.title ?? "");
  const locate = () => {
    const filled = studio.rule.value?.places.find((place) => place.pathname === studio.page.value?.pathname);
    if (filled) studio.pointOut(filled.nodeId); else jump();
  };
  return (
    <div class="cms-viewbar">
      <h2 class="cms-viewbar__heading"><LineIcon name="eye" size={18} />Live preview</h2>
      <Show when={computed(() => studio.mode.value === "content" || studio.mode.value === "rules")}>{() => (
        <button type="button" class="cms-crumb" title={computed(() => `Locate in ${name.value}`)} on:click={locate}><LineIcon name="chevron-right" size={13} /><span>{name}</span></button>
      )}</Show>
      <span class="cms-spacer" />
      <Devices studio={studio} />
      <span class="cms-sep" />
      <IconButton icon="maximize" label="Full screen preview" onClick={() => studio.setFull(true)} />
    </div>
  );
}

function FullBar({ studio }: { studio: StudioState }): Child {
  const back: Ref<HTMLButtonElement> = { current: null };
  const editing = computed(() => studio.inspect.value && studio.version.value === "draft");
  getScope().onActivate(() => {
    const opener = document.activeElement;
    back.current?.focus({ preventScroll: true });
    return () => requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const buttons = [opener, document.querySelector('.cms-viewbar [aria-label="Full screen preview"]'), document.querySelector('.cms-titlebar [aria-label="Open site preview"]')];
      buttons.find((button): button is HTMLElement => button instanceof HTMLElement && button !== document.body && button.getClientRects().length > 0)?.focus({ preventScroll: true });
    });
  });
  return (
    <div class="cms-viewbar">
      <Button elementRef={back} class="cms-back" aria-label="Back to CMS" on:click={() => studio.setFull(false)}><LineIcon name="chevron-left" /><span>Back to CMS</span></Button>
      <span class="cms-sep" />
      <button type="button" class="cms-path-menu" aria-label="Choose preview page" on:click={() => { studio.dialog.value = { kind: "pages" }; }}>
        <b>{computed(() => studio.page.value?.title ?? "")}</b><span class="cms-path">{computed(() => studio.page.value?.address ?? "")}</span><LineIcon name="chevron-down" size={15} />
      </button>
      <span class="cms-spacer" />
      <Devices studio={studio} />
      <span class="cms-spacer" />
      <Versions studio={studio} />
      <span class="cms-sep" />
      <button type="button" class="cms-tool-edit" aria-label="Edit mode" aria-pressed={editing} title="Toggle editing. Turn off to follow links." on:click={() => {
        studio.inspect.value = !editing.value;
        studio.version.value = "draft";
      }}><LineIcon name="mouse-pointer-click" /><span>Edit mode</span><i class="cms-toggle" /></button>
    </div>
  );
}

function Foot({ studio, width }: { studio: StudioState; width: ReadonlySignal<number> }): Child {
  const { frame } = studio;
  const editing = computed(() => studio.inspect.value && studio.version.value === "draft");
  const marked = computed(() => editing.value && studio.marks.value);
  const addable = computed(() => frame.full.value && editing.value && studio.entryKey.value === null
    && (studio.site.index.value?.groups(studio.page.value?.pathname ?? "") ?? []).some((group) => group.kind === "list"));
  return (
    <div class="cms-viewfoot">
      <button type="button" class="cms-mark-button" aria-pressed={marked} on:click={() => {
        studio.marks.value = !marked.value;
        studio.inspect.value = true;
        studio.version.value = "draft";
      }}><LineIcon name="scan" size={16} /><span>Show editable areas</span></button>
      <span class="cms-spacer" />
      <Show when={addable}>{() => (
        <Button class="cms-quick-add cms-preview-add" size="sm" aria-label="Add entry" on:click={() => { studio.dialog.value = { kind: "add-entry" }; }}><LineIcon name="plus" size={16} /><span>Add entry</span></Button>
      )}</Show>
      <Show when={frame.full} fallback={() => <Versions studio={studio} />}>{() => <>
        <span class="cms-micro">{computed(() => `${width.value} px`)}</span>
        <span class="cms-phone-versions"><Versions studio={studio} /></span>
      </>}</Show>
    </div>
  );
}

/** What stands on the stage when there is no page to look at, or nothing on it to look for. */
function StageNotice({ studio, shown, trouble }: { studio: StudioState; shown: ReadonlySignal<PreviewPage | null>; trouble: ReadonlySignal<string | null> }): Child {
  const slow = signal(false);
  getScope().effect(() => {
    if (shown.value) { slow.value = false; return undefined; }
    const timer = setTimeout(() => { slow.value = true; }, SLOW_MS);
    return () => clearTimeout(timer);
  });
  const message = memo((): string | null => {
    const page = studio.page.value;
    const index = studio.site.index.value;
    const key = studio.entryKey.value;
    if (!page || !index) return null;
    if (key !== null && !studio.frame.full.value && index.entry(key)?.placements.length === 0
      && !index.pages.some(({ metadata }) => metadata && entryKey({ providerId: metadata.providerId, modelId: metadata.modelId, recordId: metadata.recordId }) === key)) return "No rendered location for this entry";
    if (studio.version.value === "original" && studio.site.original.value && !studio.site.original.value.route(page.pathname)) return "This page is not on the site yet.";
    if (page.problem) return page.problem;
    if (shown.value) return null;
    return trouble.value ?? (slow.value ? "The page is taking longer than usual to load." : "Loading the page…");
  });
  return <Show when={computed(() => message.value !== null)}>{() => <p class="cms-stage__notice" role="status" title={computed(() => studio.page.value?.problemDetail ?? null)}>{computed(() => message.value ?? "")}</p>}</Show>;
}
