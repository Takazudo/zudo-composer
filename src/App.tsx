import { domainProviderConfig } from "virtual:composer-domain-providers";
import { SourceStructure } from "./app/source-structure";
import { sourceRecoveryBlocked } from "./features/host-document/recovery";
import { attachNativeAuthoringState } from "./features/native-editing/session";
import { batch, computed, flush as flushUpdates, getScope, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { createProductionProviderIntegration, ProviderIntegrationError, type ProductionProviderIntegration } from "./app/provider-integration";
import type { AppServices, WorkspaceServices } from "./app/services";
import { createFrameState } from "./app/frame/frame-state";
import { hostPresentation } from "./app/host-presentation";
import { parseIntent, formatIntent } from "./app/route-intents";
import { Button } from "./components/ui";
import { PROJECT_USAGE_CHANNELS, subscribeAuthoringPersistenceChanges } from "./app/persistence-channels";
import { publishPendingState } from "./shared/pending-broadcast";
import { createProjectAssetUsageInspection } from "./site-project/assets/usage";
import { Shell } from "./app/shell";
import { createPageLoading } from "./app/page-loading/page-loading";
import { authoringRequestsInFlight, subscribeAuthoringActivity } from "./shared/authoring-fetch";
import { isCoordinationBusy } from "./shared/coordination-error";
import { PageLoadingOverlay } from "./app/page-loading/page-loading-overlay";
import { createSiteData, type SiteData } from "./app/studio/site-data";
import { isStudioPath } from "./app/studio/studio-route";
import { Studio } from "./app/studio/studio";
import { AssetRouteContent, createAssetContentServices, versionedAssetStore } from "./features/assets";
import { createApplicationOperationGate } from "./app/operation-gate";
import { Keyed, storeSignal } from "./runtime";
import { bootstrapTheme, createThemeController, type ThemeController } from "./theme/theme";

const OPENING_BUSY_RETRY_MS = 1000;
const OPENING_BUSY_DEADLINE_MS = 60_000;

function NotFound() { return <main class="route-placeholder"><h1>Not found</h1><p>This standalone route does not exist.</p><a href="/">Return home</a></main>; }

export interface AppProps {
  /** Main bootstrapping supplies the already-observing controller. */
  themeController?: ThemeController;
  integration?: ProductionProviderIntegration;
  hostedDemo?: boolean;
  onIntegration?: (integration: ProductionProviderIntegration) => void;
  /** A source-owned editor without a saved host renderer previews pages through `/website-preview`. */
  mountPreviewFrame?: import("./app/working-page-preview").MountWorkingPreviewFrame;
}

type OpeningReason = "absent" | "invalid" | "storage";

/** What the keyed route region shows. `key` changes exactly when the region must remount. */
type RouteView =
  | { readonly key: string; readonly kind: "opening" }
  | { readonly key: string; readonly kind: "opening-failed" }
  | { readonly key: string; readonly kind: "invalid"; readonly message: string }
  | { readonly key: string; readonly kind: "route"; readonly path: string; readonly location: string };

/**
 * The read models and services one provider graph owns. They are created with
 * the graph and disposed when it is replaced or the App unmounts.
 */
function createWorkspaceResources(providers: ProductionProviderIntegration, hostedDemo: boolean) {
  // One read model for every destination, search included; it reads nothing until the first of them starts it.
  const site: SiteData = createSiteData({
    source: providers, catalog: providers.componentProvider.catalog, manifest: providers.componentProvider.manifest, presentation: hostPresentation,
    // A demo opens a new workspace on every load, so its unsaved edits belong to the project.
    draftScope: (project) => (hostedDemo ? `demo:${project.id}` : providers.workspace.id ?? project.id),
  });
  const assetContentServices = createAssetContentServices(
    providers.contentProviders,
    () => providers.sessions.flush(),
    (listener) => subscribeAuthoringPersistenceChanges(PROJECT_USAGE_CHANNELS, listener),
    createProjectAssetUsageInspection({
      readProject: async () => { const result = await providers.getCurrentSiteProject({ flushSessions: false }); if (result.status !== "ready") throw new Error(result.error.message); return result.project; },
      catalog: providers.componentProvider.catalog,
      assetStore: providers.assetProvider?.store,
      href: (location) => {
        const path = location.selectionPath ?? location.valuePath;
        return location.domain === "content" && location.modelId
          ? formatIntent({ route: "content", providerId: location.providerId, modelId: location.modelId, entryId: location.recordId, ...(location.fieldId ? { fieldId: location.fieldId } : {}), ...(path.length ? { valuePath: path } : {}) })
          : formatIntent({ route: "composer", providerId: location.providerId, compositionId: location.sourceRecordId ?? location.recordId });
      },
    }),
  );
  const assetStore = providers.assetProvider?.store ? versionedAssetStore(providers.assetProvider) : undefined;
  const assetPickerCapabilities = { upload: assetStore?.capabilities.replace === true && typeof assetStore.upload === "function" };
  return {
    site,
    assetContentServices,
    assetPickerCapabilities,
    dispose() {
      site.dispose();
    },
  };
}

export function App({ themeController, integration, hostedDemo = false, onIntegration, mountPreviewFrame }: AppProps = {}): Child {
  if (domainProviderConfig?.sourceOwned && sourceRecoveryBlocked(() => window.localStorage, window.location.origin, domainProviderConfig.sourceWorkspaceId)) {
    return <main class="route-placeholder"><h1>Page recovery required</h1>
      <p role="alert">Editing is paused. Preserve this browser profile and reconcile the earlier save in its original editor before reopening this workspace.</p></main>;
  }
  const scope = getScope();
  const operationGate = createApplicationOperationGate();
  const ownedThemeController = themeController ? null : createThemeController(bootstrapTheme());
  const activeThemeController = themeController ?? ownedThemeController!;
  const themeSnapshot = storeSignal(scope, {
    getSnapshot: () => activeThemeController.getSnapshot(),
    subscribe: (listener) => activeThemeController.subscribe(() => listener()),
  });
  scope.onCleanup(() => ownedThemeController?.dispose());

  const providers = signal(integration ?? createProductionProviderIntegration());
  const resources = signal(createWorkspaceResources(providers.value, hostedDemo));
  const location = signal(window.location.pathname + window.location.search + window.location.hash);
  const routeEpoch = signal(0);
  const busy = signal(false);
  const error = signal<string | null>(null);
  const ready = signal(false);
  const openingReason = signal<OpeningReason | null>(null);
  const nativeStale = signal(false);
  const frame = createFrameState(scope);
  const openingFailed = (cause: unknown) => {
    batch(() => {
      openingReason.value = cause instanceof ProviderIntegrationError ? cause.sourceReason ?? "storage" : "storage";
      error.value = cause instanceof Error ? cause.message : "Workspace initialization failed.";
    });
  };
  const pageLoading = createPageLoading({ inFlight: authoringRequestsInFlight, subscribe: subscribeAuthoringActivity });
  let navigationTicket = 0;
  let replacing = false;
  let historyIndex: number = Number.isInteger(window.history.state?.workspaceIndex) ? window.history.state.workspaceIndex : 0;
  let traversal: { phase: "restoring" | "waiting" | "committing"; target: string; targetIndex: number; delta: number; endLoading: () => void } | null = null;
  window.history.replaceState({ ...window.history.state, workspaceIndex: historyIndex }, "");
  scope.onCleanup(() => {
    traversal?.endLoading();
    operationGate.dispose();
    resources.value.dispose();
    pageLoading.dispose();
  });

  const flush = async () => {
    const outcome = await providers.value.sessions.flush();
    if (outcome.status === "failed") throw new Error(outcome.failures.map((failure) => `${failure.feature} (${failure.providerId}${failure.recordId ? ` / ${failure.recordId}` : ""}): ${failure.error.message}`).join("; "));
    if (outcome.status === "changed") throw new Error("Edits changed while saving. Finish the edit and try navigation again.");
  };
  const focusDestination = () => requestAnimationFrame(() => document.getElementById("workspace-destination")?.focus());
  const navigate = async (href: string, replace = false, source?: Element | null): Promise<boolean> => {
    if (replacing || traversal) return false;
    const ticket = ++navigationTicket;
    const endLoading = pageLoading.begin(source);
    batch(() => { busy.value = true; error.value = null; });
    try {
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) throw new Error("This is not a workspace destination.");
      await flush();
      if (ticket !== navigationTicket) return false;
      if (url.pathname === "/composer/preview") { window.location.assign(url.href); return true; }
      const next = url.pathname + url.search + url.hash;
      const current = location.value;
      if (replace || next !== current) {
        if (!replace) historyIndex++;
        window.history[replace ? "replaceState" : "pushState"]({ workspaceIndex: historyIndex }, "", next);
      }
      batch(() => {
        if (next !== current) routeEpoch.value += 1;
        location.value = next;
      });
      pageLoading.settle(source);
      focusDestination();
      return true;
    } catch (cause) { if (ticket === navigationTicket) error.value = cause instanceof Error ? cause.message : "Navigation failed."; return false; }
    finally { endLoading(); if (ticket === navigationTicket) busy.value = false; }
  };
  const replaceWorkspace = async (action: () => Promise<ProductionProviderIntegration>): Promise<boolean> => {
    if (replacing || traversal || busy.value) return false;
    const releaseGate = operationGate.claim("replacement"); if (!releaseGate) return false;
    replacing = true;
    const endLoading = pageLoading.begin();
    batch(() => { busy.value = true; error.value = null; });
    try {
      await flush();
      const replacement = await action();
      if (operationGate.disposed) return false;
      if (replacement === providers.value) { ready.value = true; return true; }
      const previous = resources.value;
      batch(() => {
        providers.value = replacement;
        resources.value = createWorkspaceResources(replacement, hostedDemo);
        ready.value = true;
      });
      previous.dispose();
      // The swap is committed once the new graph's routes have rendered.
      await flushUpdates();
      pageLoading.settle();
      return true;
    }
    catch (cause) { error.value = cause instanceof Error ? cause.message : "Workspace could not be opened. The existing workspace remains selected."; return false; }
    finally { endLoading(); replacing = false; busy.value = false; releaseGate(); }
  };
  const retry = async () => {
    batch(() => { busy.value = true; error.value = null; });
    try { const result = await providers.value.initialization.retry(); if (result.status !== "ready") throw result.error; ready.value = true; }
    catch (cause) { openingFailed(cause); }
    finally { busy.value = false; }
  };

  scope.effect(() => {
    const current = providers.value;
    onIntegration?.(current);
  });
  scope.effect(() => {
    const current = providers.value;
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    ready.value = false;
    // Another tab's coordination round refuses this tab until it settles; that
    // is a wait, not a failed open, so keep the healthy opening state meanwhile.
    const failed = (cause: unknown) => {
      if (!live) return;
      if (isCoordinationBusy(cause) && Date.now() - started < OPENING_BUSY_DEADLINE_MS) timer = setTimeout(() => attempt(() => current.initialization.retry()), OPENING_BUSY_RETRY_MS);
      else openingFailed(cause);
    };
    const attempt = (open: () => ReturnType<typeof current.initialization.initialize>) => void open().then((result) => {
      if (!live) return;
      if (result.status === "ready") batch(() => { ready.value = true; error.value = null; });
      else failed(result.error);
    }).catch(failed);
    attempt(() => current.initialization.initialize());
    return () => { live = false; clearTimeout(timer); };
  });

  scope.onActivate(() => {
    const pop = (event: PopStateEvent) => {
      // The shell owns browser traversal while mounted. Feature coordinators
      // must not independently transition before the workspace save barrier.
      event.stopImmediatePropagation();
      const target = window.location.pathname + window.location.search + window.location.hash;
      const transition = traversal;
      if (transition?.phase === "committing") {
        historyIndex = transition.targetIndex;
        window.history.replaceState({ ...window.history.state, workspaceIndex: historyIndex }, "");
        traversal = null; pageLoading.settle(); transition.endLoading();
        batch(() => { routeEpoch.value += 1; location.value = target; busy.value = false; });
        focusDestination();
        return;
      }
      if (transition?.phase === "restoring") {
        if (Number.isInteger(event.state?.workspaceIndex) && event.state.workspaceIndex !== historyIndex) { window.history.go(historyIndex - event.state.workspaceIndex); return; }
        transition.phase = "waiting";
        void flush().then(() => { if (traversal !== transition) return; transition.phase = "committing"; window.history.go(transition.delta); }).catch((cause: unknown) => {
          if (traversal !== transition) return;
          traversal = null; transition.endLoading();
          batch(() => { busy.value = false; error.value = cause instanceof Error ? cause.message : "Navigation failed."; });
        });
        return;
      }
      const targetIndex = Number.isInteger(event.state?.workspaceIndex) ? event.state.workspaceIndex as number : historyIndex - 1;
      const delta = targetIndex - historyIndex;
      if (!delta) return;
      navigationTicket++; // Supersede any pending link navigation before rolling back.
      if (!traversal && !providers.value.sessions.hasPending) {
        // Nothing waits for a save, so the destination can show at once.
        historyIndex = targetIndex;
        window.history.replaceState({ ...window.history.state, workspaceIndex: historyIndex }, "");
        const stays = isStudioPath(new URL(target, window.location.origin).pathname) && isStudioPath(path.value);
        batch(() => { routeEpoch.value += 1; location.value = target; error.value = null; });
        if (!stays) focusDestination();
        return;
      }
      // Restore the current entry by traversal, never by overwriting the
      // destination. A rejected flush leaves Back/Forward history intact.
      traversal?.endLoading();
      traversal = { phase: "restoring", target, targetIndex, delta, endLoading: pageLoading.begin() };
      batch(() => { busy.value = true; error.value = null; });
      window.history.go(-delta);
    };
    const selection = (event: Event) => {
      const next = window.location.pathname + window.location.search + window.location.hash;
      if ((event as CustomEvent).detail === "push") historyIndex++;
      window.history.replaceState({ ...window.history.state, workspaceIndex: historyIndex }, "");
      location.value = next; pageLoading.settle();
    };
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const anchor = event.target.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target || anchor.hasAttribute("download") || anchor.getAttribute("aria-disabled") === "true") return;
      const url = new URL(anchor.href);
      // Only authoring routes. `/site*` and `/website-preview*` are separate
      // visitor documents now, so taking one over here could only push it into a
      // shell that no longer renders it.
      if (url.origin !== window.location.origin || !["/", "/content", "/composer", "/mapping", "/sitemapper", "/assets"].includes(url.pathname)) return;
      event.preventDefault(); void navigate(url.href, false, anchor);
    };
    const warn = (event: BeforeUnloadEvent) => { if (providers.value.sessions.hasPending || operationGate.kind === "replacement") { event.preventDefault(); event.returnValue = ""; } };
    const stale = () => { nativeStale.value = true; };
    window.addEventListener("popstate", pop, true);
    window.addEventListener("workspace-route-selection", selection);
    document.addEventListener("click", click);
    window.addEventListener("beforeunload", warn);
    window.addEventListener("native-authoring-stale", stale);
    return () => {
      window.removeEventListener("popstate", pop, true);
      window.removeEventListener("workspace-route-selection", selection);
      document.removeEventListener("click", click);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("native-authoring-stale", stale);
    };
  });
  scope.effect(() => {
    const current = providers.value;
    return attachNativeAuthoringState(() => current.sessions.hasPending || operationGate.busy, async () => !operationGate.busy && (await current.sessions.flush()).status === "ready");
  });
  // Hint other tabs (the working preview) whether this editor has unflushed
  // writes. Editor documents only — the visitor documents mounted by
  // src/main.tsx never publish.
  // The id is undefined until `initialization.initialize()` lands, and the
  // module publishes nothing until then; `ready` turning true is where the
  // resolved id is re-read.
  const publishingWorkspaceId = computed(() => {
    void ready.value;
    return providers.value.workspace.id;
  });
  scope.effect(() => {
    const current = providers.value;
    return publishPendingState({
      workspaceId: publishingWorkspaceId.value,
      getPending: () => current.sessions.hasPending,
      subscribe: (listener) => current.sessions.subscribe(listener),
    });
  });
  const path = computed(() => new URL(location.value, window.location.origin).pathname);
  scope.effect(() => {
    const current = providers.value;
    if (path.value === "/sitemapper") void current.compositionCatalog.listCompositions().catch(() => undefined);
  });

  const workspace = computed<WorkspaceServices>(() => {
    const current = providers.value;
    return {
      integration: current,
      navigate: (href, source) => navigate(href, false, source),
      reset: () => replaceWorkspace(() => current.workspace.reset()),
      open: (id) => replaceWorkspace(() => current.workspace.open(id)),
      busy,
      error,
    };
  });

  const routeView = computed<RouteView>(() => {
    const current = providers.value;
    const workspaceId = publishingWorkspaceId.value ?? "opening";
    const prefix = `${workspaceId}:${routeEpoch.value}`;
    if (!ready.value && !openingReason.value) return { key: `${prefix}:opening`, kind: "opening" };
    if (!ready.value) return { key: `${prefix}:opening-failed`, kind: "opening-failed" };
    const intent = parseIntent(location.value);
    const target = intent.status === "matched" ? intent.intent : null;
    const providerKnown = !target || !("providerId" in target) || (target.route === "content" ? current.contentProviders.some((provider) => provider.descriptor.id === target.providerId) : target.route === "composer" ? current.compositionProviders.some((provider) => provider.descriptor.id === target.providerId) : target.route === "mapping" ? current.mappingProviders.some((provider) => provider.descriptor.id === target.providerId) : target.route === "assets" ? current.assetProvider?.descriptor.id === target.providerId : current.sitemapProvider.descriptor?.id === target.providerId);
    if (intent.status === "invalid" || !providerKnown) {
      const message = intent.status === "invalid" ? intent.message : "The requested provider is unavailable. No other record was selected.";
      return { key: `${prefix}:invalid:${message}`, kind: "invalid", message };
    }
    // Sitemap, Content and Compositions are one mounted editor that follows the address by itself,
    // so the preview and what is being typed survive a change between them.
    if (isStudioPath(path.value)) return { key: `${workspaceId}:studio`, kind: "route", path: path.value, location: location.value };
    const mountedKey = target && "providerId" in target ? String(target.providerId) : "";
    return { key: `${prefix}:route:${path.value}:${mountedKey}`, kind: "route", path: path.value, location: location.value };
  });

  function OpeningFailed() {
    const reason = openingReason;
    return <main class="cms-opening"><h1 class="cms-opening__title">Open workspace</h1>
      <p class="cms-opening__text">{computed(() => reason.value === "absent" ? "No SiteProject is activated. Generate the project from its source, then retry opening." : reason.value === "invalid" ? "The activated SiteProject is invalid. Fix the configured source, then retry opening." : "The workspace could not be read or opened. Retry opening after resolving the storage error. Existing drafts remain stored.")}</p>
      <div class="cms-opening__actions">
        <Button disabled={busy} on:click={() => void retry()}>Retry opening</Button>
        <Button disabled={computed(() => busy.value || reason.value === "absent" || reason.value === "invalid")} on:click={() => void replaceWorkspace(() => providers.value.workspace.reset())}>Create fresh workspace</Button>
      </div>
    </main>;
  }

  /** One mounted route. It reads the graph and its resources once: a change of either remounts it. */
  function RouteContent({ view }: { view: ReadonlySignal<RouteView> }): Child {
    const current = view.value;
    if (current.kind === "opening") return <main class="cms-opening" aria-busy="true"><h1 class="cms-opening__title">Open workspace</h1>
      <p class="cms-opening__status" role="status"><span class="cms-opening__spinner" aria-hidden="true" />Opening the selected workspace…</p>
    </main>;
    if (current.kind === "opening-failed") return <OpeningFailed />;
    if (current.kind === "invalid") return <main class="route-placeholder"><h1>Invalid workspace link</h1><p role="alert">{current.message}</p></main>;
    const graph = providers.value;
    const owned = resources.value;
    const services: AppServices = { workspace: workspace.value, frame, site: owned.site, pageLoading };
    const intent = parseIntent(current.location);
    const target = intent.status === "matched" ? intent.intent : null;
    const creation = domainProviderConfig?.sourceOwned ? { limits: domainProviderConfig.createLimits, navigate } : undefined;
    if (isStudioPath(current.path)) return <Studio hostedDemo={hostedDemo} services={services} location={location} mountPreviewFrame={mountPreviewFrame} assetPickerCapabilities={owned.assetPickerCapabilities} />;
    switch (current.path) {
      case "/mapping":
        return <SourceStructure graph={graph} creation={creation} path={current.path} target={target} workingPreview={mountPreviewFrame} />;
      case "/assets":
        return <AssetRouteContent services={services} provider={graph.assetProvider} contentServices={owned.assetContentServices} usageHref={({ valuePath, ...location }) => formatIntent({ route: "content", ...location, ...(valuePath.length ? { valuePath } : {}) })} />;
      default:
        return <NotFound />;
    }
  }

  return <>
    <Shell path={location} themeController={activeThemeController} themeSnapshot={themeSnapshot} frame={frame} site={computed(() => (ready.value ? resources.value.site : null))}
      navigate={(href) => { void navigate(href); }} busy={busy} error={error} hostedDemo={hostedDemo}>
      <>
        <Show when={nativeStale}>{() => <p role="alert">This tab retains edits from an older draft revision. Keep and copy/export pending values before reopening current records. Old writes are blocked; reconnecting cannot overwrite the newer draft.</p>}</Show>
        <Keyed value={routeView} by={(view) => view.key}>{(view) => <div class="cms-route-content"><RouteContent view={view} /></div>}</Keyed>
      </>
    </Shell>
    <PageLoadingOverlay loading={pageLoading} />
  </>;
}
