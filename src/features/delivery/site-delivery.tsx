import { computed, ErrorBoundary, getScope, signal, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { Keyed } from "../../runtime";
import { liveSlot, Rebuild } from "../../components/rebuild";
import { toSignal, type MaybeSignal } from "../../components/reactive";
import type { ProductionProviderIntegration } from "../../app/provider-integration";
import { type SiteBuildPlan, type SiteCompiledRoute } from "../../site-project/compiler";
import type { WorkspaceCapture } from "../../app/workspace-snapshot";
import { validateSiteProject, type SiteProject } from "../../site-project";
import { compiledPageHead, pinnedImageUrl, type HeadTag } from "../../site-project/page-head";
import { applyPageHead } from "./page-head";
import type { SitemapDocument } from "../../sitemapper/model/types";
import { followDeliveryLinks, normalizeDeliveryLink, type DeliveryBasePath } from "./routing";
import { DeliveryRuntime, type DeliveryComponentError } from "./runtime";
import { matchDeliveryRoute } from "./routing";
import { deliveryBasePath, validateActivatedDeliveryArtifact, type DeliverySourceContract } from "./source";
import { PreviewStrip } from "./preview-strip";
import { subscribePendingState } from "../../shared/pending-broadcast";
import { activeSitemap, loadWorkingPreviewSnapshot } from "./working-preview";

export { loadWorkingPreviewSnapshot } from "./working-preview";

type DeliveryState =
  | { status: "loading" }
  | { status: "provider-error"; message: string; retryable: boolean }
  | { status: "validation-error"; message: string }
  | { status: "compiler-error"; message: string }
  | { status: "ready"; sourceKind: "activated-local" | "working-preview" | "static"; project: SiteProject; build: SiteBuildPlan; sitemap: SitemapDocument };

/**
 * Trailing-edge window for a working-preview re-capture. One editor save lands
 * as a burst of committed writes — one notification per provider channel — and
 * this coalesces them; the in-flight guard, not this delay, is what keeps
 * captures from stacking up while one is still compiling.
 */
export const RECAPTURE_DEBOUNCE_MS = 300;

const UNAVAILABLE_ACTIVATED = "The local release could not be loaded.";
const UNAVAILABLE_WORKING = "The current edits could not be loaded.";
export const ACTIVATED_LABEL = "Local release — not deployed";
export const WORKING_PREVIEW_LABEL = "Preview of current edits — not released";
const DATA_BLOCKED = "The latest site data did not pass validation.";
const BUILD_BLOCKED = "This site cannot be published until its configuration is fixed.";

/** Why a working-preview re-capture failed, in the copy its own state branch uses. */
function recaptureFailure(state: DeliveryState): string | undefined {
  if (state.status === "provider-error") return `${UNAVAILABLE_WORKING} ${state.message}`;
  if (state.status === "validation-error") return `${DATA_BLOCKED} ${state.message}`;
  if (state.status === "compiler-error") return `${BUILD_BLOCKED} ${state.message}`;
  return undefined;
}

export async function loadDeliverySnapshot(source: DeliverySourceContract): Promise<DeliveryState> {
  if (source.kind === "working-preview") return loadWorkingPreviewSnapshot(source.providers);
  if (source.kind === "static") {
    const validated = validateSiteProject(structuredClone(source.project), { componentPack: source.componentProvider.manifest });
    if (!validated.ok) return { status: "validation-error", message: validated.diagnostics.map(({ message }) => message).join(" ") };
    const sitemap = activeSitemap(validated.project);
    return sitemap ? { status: "ready", sourceKind: "static", project: validated.project, build: structuredClone(source.build), sitemap } : { status: "validation-error", message: "The active Sitemap is unavailable." };
  }
  const selected = source.read();
  if (selected.status === "no-active") return { status: "provider-error", message: selected.message, retryable: true };
  if (selected.status === "error") return { status: "provider-error", message: selected.message, retryable: true };
  const integrity = validateActivatedDeliveryArtifact(selected.artifact, source.componentProvider.manifest);
  if (integrity) return { status: "compiler-error", message: integrity };
  const validated = validateSiteProject(structuredClone(selected.artifact.project), { componentPack: source.componentProvider.manifest });
  if (!validated.ok) return { status: "validation-error", message: validated.diagnostics.map(({ message }) => message).join(" ") };
  const sitemap = activeSitemap(validated.project);
  return sitemap ? { status: "ready", sourceKind: selected.artifact.kind, project: validated.project, build: structuredClone(selected.artifact.build), sitemap } : { status: "validation-error", message: "The activated Sitemap is unavailable." };
}

async function retryDeliverySnapshot(source: DeliverySourceContract): Promise<DeliveryState> {
  try {
    if (source.kind === "working-preview") { const recovery = await source.providers.initialization.retry(); if (recovery.status === "error") return { status: "provider-error", message: recovery.error.message, retryable: recovery.error.retryable }; }
    return loadDeliverySnapshot(source);
  } catch (error) {
    return { status: "provider-error", message: error instanceof Error ? error.message : "The delivery snapshot retry failed.", retryable: true };
  }
}

function DeliveryUnavailable({ error }: { error: unknown }): Child {
  console.error("Delivery page failed", error);
  return <main class="site-delivery__state"><h1>Page unavailable</h1><p>This page could not be displayed safely.</p></main>;
}

/** One non-page state: loading, an error, or a missing route. */
interface StatePage { heading: string; message: Child; action?: Child; busy?: boolean; focus: boolean }

/**
 * Every state page shares one mounted <main>, so its live region persists
 * while the heading and message change, and a retry that lands on another
 * state can move focus to it.
 */
function StateMessage({ page, onFocused }: { page: ReadonlySignal<StatePage>; onFocused: () => void }): Child {
  const scope = getScope();
  const root: Ref<HTMLElement> = { current: null };
  scope.effect(() => { if (page.value.focus) { root.current?.focus(); onFocused(); } });
  const heading = computed(() => page.value.heading);
  const busy = computed(() => page.value.busy || undefined);
  return <main ref={root} class="site-delivery__state" data-site-delivery-state tabindex={-1} aria-busy={busy}>
    <div role="status" aria-live="polite" aria-atomic="true"><h1>{heading}</h1><p>{liveSlot(computed(() => page.value.message))}</p></div>
    {liveSlot(computed(() => page.value.action ?? null))}
  </main>;
}

function DeliveryChrome({ route, pack, report, focus, onFocused, basePath }: { route: ReadonlySignal<SiteCompiledRoute>; pack: ProductionProviderIntegration["componentProvider"]["pack"]; report: (detail: DeliveryComponentError) => void; focus?: boolean; onFocused?: () => void; basePath: DeliveryBasePath }): Child {
  const scope = getScope();
  const content: Ref<HTMLElement> = { current: null };
  scope.effect(() => {
    void route.value;
    return content.current ? followDeliveryLinks(content.current, basePath) : undefined;
  });
  scope.onActivate(() => { if (focus) { content.current?.focus(); onFocused?.(); } });
  const guardLink = (event: MouseEvent): void => {
    const target = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a") : null;
    if (!target || !content.current?.contains(target)) return;
    if (!target.closest(".zc-prose-md")) return;
    const hadHref = target.hasAttribute("href");
    if (hadHref && normalizeDeliveryLink(target, basePath) === undefined) event.preventDefault();
  };
  // Pack components take plain props, so a new compiled composition (another
  // route, or a re-captured draft) remounts the page body; the chrome and its
  // <main> stay.
  const composition = computed(() => route.value.composition);
  // Every base path renders the visitor shape: the site owns its header,
  // navigation, breadcrumbs and footer as global-template nodes, and the tool
  // keeps only the skip link and <main>.
  return <div class="site-root">
    <a class="site-root__skip" href="#main-content">Skip to main content</a>
    <main ref={content} class="site-root__main" id="main-content" tabindex={-1} {...{ "on:click:capture": guardLink }}>
      <Rebuild value={composition}>{(value) => <DeliveryRuntime composition={value} pack={pack} onComponentError={report} basePath={basePath} />}</Rebuild>
    </main>
  </div>;
}

/** What the page body shows: a ready route keeps one key so its chrome survives navigation and re-capture. */
type DeliveryView =
  | { key: "page"; kind: "page"; page: StatePage }
  | { key: "ready"; kind: "ready"; route: SiteCompiledRoute };

export interface SiteDeliveryProps {
  source: DeliverySourceContract;
  /** The visitor address; pass a signal to follow in-place navigation without reloading the snapshot. */
  pathname?: MaybeSignal<string>;
  hostedDemo?: boolean;
  onReady?: (build: SiteBuildPlan) => void;
  onComponentError?: (detail: DeliveryComponentError) => void;
}

export function SiteDelivery({ source, pathname: pathnameProp = window.location.pathname, hostedDemo = false, onReady, onComponentError = (detail) => console.error("Delivery component failed", detail) }: SiteDeliveryProps): Child {
  const scope = getScope();
  const pathname = toSignal(pathnameProp);
  const state = signal<DeliveryState>({ status: "loading" });
  // The broadcast only reports transitions, so `false` is the starting truth
  // rather than something this tab waits to be told.
  const pending = signal(false);
  const refreshing = signal(false);
  const recaptureError = signal<string | undefined>(undefined);
  let request = 0;
  let focusAfterRetry = false;
  // Whether a working page has ever reached the screen, which decides whether
  // a later failure replaces it or is reported beside it. A retry renders one
  // too, so this cannot live in the re-capture activation's own closure.
  let rendered = false;
  const live = (): boolean => !scope.abortSignal.aborted;
  // This document builds its own integration, whose id resolves inside the
  // first capture, so the id is re-read whenever a snapshot settles and the
  // subscription finally opens then. The id must come from the same identity
  // source the publisher uses — a capture can settle `unavailable`, and a
  // reader waiting on one would never subscribe at all.
  if (source.kind === "working-preview") {
    let subscribed: { id: string | undefined; stop: () => void } | undefined;
    scope.effect(() => {
      void state.value;
      const id = source.providers.workspace.id;
      if (subscribed && subscribed.id === id) return;
      subscribed?.stop();
      subscribed = { id, stop: subscribePendingState(id, (value) => { if (live()) pending.value = value; }) };
    });
    scope.onCleanup(() => { subscribed?.stop(); subscribed = undefined; });
  }
  scope.onActivate(() => {
    if (source.kind !== "working-preview") {
      const current = ++request;
      void loadDeliverySnapshot(source).then((next) => { if (live() && request === current) state.value = next; });
      return () => { request += 1; };
    }
    const { providers } = source;
    let disposed = false;
    let running = false;
    let again = false;
    let initial = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (): void => {
      if (disposed) return;
      // A capture in flight already has a re-run waiting on it, so a change
      // arriving now can only ever queue that one trailing run.
      if (running) { again = true; return; }
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => { timer = undefined; run(); }, RECAPTURE_DEBOUNCE_MS);
    };
    const settle = (next: DeliveryState, snapshot: WorkspaceCapture | undefined, current: number): void => {
      running = false;
      if (disposed) return;
      // `again` is the only record of a write that committed inside this
      // capture's own window, so it is consumed here even when a newer
      // request — a Retry — has already superseded this run. Dropping it
      // there would leave the preview serving a draft it was told is stale
      // until something unrelated changed again.
      const queued = again;
      again = false;
      if (request !== current) { refreshing.value = false; if (queued) schedule(); return; }
      if (next.status === "ready") { rendered = true; recaptureError.value = undefined; state.value = next; }
      // A re-capture that fails keeps the last good render on screen and
      // reports why through the strip; only a first load has nothing to keep.
      else if (rendered) recaptureError.value = recaptureFailure(next);
      else state.value = next;
      if (queued) { schedule(); return; }
      if (!snapshot) { refreshing.value = false; return; }
      // Change notifications are a hint, so this render is only declared
      // current once the captured tokens themselves still agree.
      void providers.isCaptureCurrent(snapshot).then(
        (fresh) => { if (disposed || request !== current) return; if (fresh) refreshing.value = false; else schedule(); },
        () => { if (!disposed && request === current) refreshing.value = false; },
      );
    };
    const run = (): void => {
      if (disposed) return;
      running = true;
      again = false;
      refreshing.value = !initial;
      initial = false;
      const current = ++request;
      let snapshot: WorkspaceCapture | undefined;
      void loadWorkingPreviewSnapshot(providers, (value) => { snapshot = value; }).then((next) => settle(next, snapshot, current));
    };
    // Installed before the first capture starts, in this same synchronous
    // block: a write committing between capture start and capture end would
    // otherwise never be heard, and the preview would keep serving a draft it
    // already knows is stale.
    const stop = providers.subscribeChanges(schedule);
    run();
    return () => { disposed = true; stop(); if (timer !== undefined) clearTimeout(timer); request += 1; };
  });
  if (source.kind === "activated" && source.subscribe) {
    const subscribe = source.subscribe;
    scope.onActivate(() => subscribe(() => {
      const current = ++request;
      state.value = { status: "loading" };
      void loadDeliverySnapshot(source).then((next) => { if (live() && request === current) state.value = next; });
    }));
  }
  // The entry that owns this document installs its navigation from the routes
  // a ready build carries, so it learns them from the one snapshot load here
  // rather than compiling the working draft a second time.
  scope.effect(() => { const current = state.value; if (current.status === "ready") onReady?.(current.build); });
  const basePath: DeliveryBasePath = deliveryBasePath(source);
  const route = computed(() => { const current = state.value; return current.status === "ready" ? matchDeliveryRoute(current.build.routes, pathname.value, basePath) : undefined; });
  const pageTitle = computed(() => {
    const current = state.value;
    return current.status === "ready"
      ? `${route.value?.displayTitle ?? "Page not found"} — ${current.project.name}`
      : current.status === "loading"
        ? "Loading site — Site delivery"
        : current.status === "provider-error"
          ? "Site unavailable — Site delivery"
          : current.status === "validation-error"
            ? "Site data blocked — Site delivery"
            : "Site build blocked — Site delivery";
  });
  const headTags = computed((): readonly HeadTag[] => {
    const current = state.value, matched = route.value;
    if (current.status !== "ready" || !matched) return [];
    if (source.kind === "static") return source.heads?.[matched.pathname] ?? [];
    const selected = source.kind === "activated" ? source.read() : undefined;
    const imageUrl = pinnedImageUrl(selected?.status === "ready" ? selected.artifact.assetPins : []);
    return source.declared ? compiledPageHead(current.project, matched, source.declared, imageUrl)?.tags ?? [] : [];
  });
  const prior = document.title;
  scope.effect(() => {
    applyPageHead(document, headTags.value);
    if (!headTags.value.some((tag) => tag.tag === "title" && tag.text)) document.title = pageTitle.value;
  });
  scope.onCleanup(() => { applyPageHead(document, []); document.title = prior; });
  const completeRetryFocus = (): void => { focusAfterRetry = false; };
  const retry = (): void => {
    const current = ++request;
    focusAfterRetry = true;
    recaptureError.value = undefined;
    state.value = { status: "loading" };
    void retryDeliverySnapshot(source).then((next) => { if (!live() || request !== current) return; if (next.status === "ready") rendered = true; state.value = next; });
  };
  // `/site` serves the activated local release; `/website-preview` compiles the
  // current authoring snapshot, which no release has captured yet.
  const label = source.kind === "activated" ? ACTIVATED_LABEL : WORKING_PREVIEW_LABEL;
  // Freshness is a working-preview concern only; an activated release is a
  // finished artifact and passes none of these.
  const freshness = source.kind === "working-preview" ? { pending, refreshing, error: recaptureError } : {};
  // Only a matched ready route offers the strip's picker.
  const stripRoutes = computed(() => { const current = state.value; return current.status === "ready" && route.value ? current.build.routes : undefined; });
  const componentProvider = source.kind === "working-preview" ? source.providers.componentProvider : source.componentProvider;
  const statePage = (current: Exclude<DeliveryState, { status: "ready" }>): StatePage => {
    if (current.status === "loading") return { heading: "Loading site", message: source.kind === "activated" ? "Reading the local release…" : source.kind === "static" ? "Reading the published site…" : "Saving and building the current edits…", busy: true, focus: false };
    if (current.status === "provider-error") return { heading: "Site unavailable", message: <>{source.kind === "activated" ? UNAVAILABLE_ACTIVATED : UNAVAILABLE_WORKING} {current.message}</>, action: current.retryable ? <button type="button" on:click={retry}>Retry loading site</button> : undefined, focus: focusAfterRetry };
    if (current.status === "validation-error") return { heading: "Site data blocked", message: <>{DATA_BLOCKED} {current.message}</>, focus: focusAfterRetry };
    return { heading: "Site build blocked", message: <>{BUILD_BLOCKED} {current.message}</>, focus: focusAfterRetry };
  };
  const view = computed((): DeliveryView => {
    const current = state.value;
    if (current.status !== "ready") return { key: "page", kind: "page", page: statePage(current) };
    const matched = route.value;
    if (matched) return { key: "ready", kind: "ready", route: matched };
    return { key: "page", kind: "page", page: { heading: "Page not found", message: source.kind === "static" ? "There is no page at this address." : "This page is not present in the selected delivery snapshot.", action: <a href={basePath}>Return to site home</a>, focus: focusAfterRetry } };
  });
  const renderView = (item: ReadonlySignal<DeliveryView>): Child => {
    const initialView = item.value;
    // A retained key keeps its branch while the view changes kind on its way
    // out, so each branch holds its own last value.
    if (initialView.kind === "page") {
      let lastPage = initialView.page;
      return <StateMessage page={computed(() => { const current = item.value; if (current.kind === "page") lastPage = current.page; return lastPage; })} onFocused={completeRetryFocus} />;
    }
    let lastRoute = initialView.route;
    const readyRoute = computed(() => { const current = item.value; if (current.kind === "ready") lastRoute = current.route; return lastRoute; });
    return <ErrorBoundary children={() => <DeliveryChrome route={readyRoute} pack={componentProvider.pack} report={onComponentError} focus={focusAfterRetry} onFocused={completeRetryFocus} basePath={basePath} />} fallback={(error) => <DeliveryUnavailable error={error} />} />;
  };
  const body = <Keyed value={view} by={(value) => value.key}>{renderView}</Keyed>;
  // A site delivered at its own origin root is the published document itself,
  // so only the tool's own base paths carry the strip. The strip stays mounted
  // through every state so its live region is never re-created.
  if (basePath === "/") return body;
  return <>
    <PreviewStrip label={label} basePath={basePath} pathname={pathname} hostedDemo={hostedDemo} routes={stripRoutes} {...freshness} />
    {body}
  </>;
}
