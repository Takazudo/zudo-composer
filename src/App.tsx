import { domainProviderConfig } from "virtual:composer-domain-providers";
import { batch, computed, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { createFrameState } from "./app/frame/frame-state";
import { hostPresentation } from "./app/host-presentation";
import { MessagePage } from "./app/message-page";
import { createProductionProviderIntegration, ProviderIntegrationError, type ProductionProviderIntegration } from "./app/provider-integration";
import { parseIntent, type RouteIntent } from "./app/route-intents";
import { Shell } from "./app/shell";
import { createSiteData, type SiteData } from "./app/studio/site-data";
import { Studio } from "./app/studio/studio";
import { isStudioPath } from "./app/studio/studio-route";
import { Button } from "./components/ui";
import { sourceRecoveryBlocked } from "./features/host-document/recovery";
import { attachNativeAuthoringState } from "./features/native-editing/session";
import { Keyed, storeSignal } from "./runtime";
import { isCoordinationBusy } from "./shared/coordination-error";
import { publishPendingState } from "./shared/pending-broadcast";
import { bootstrapTheme, createThemeController, type ThemeController } from "./theme/theme";

const OPENING_BUSY_RETRY_MS = 1000;
const OPENING_BUSY_DEADLINE_MS = 60_000;

export interface AppProps {
  /** Main bootstrapping supplies the already-observing controller. */
  themeController?: ThemeController;
  integration?: ProductionProviderIntegration;
  hostedDemo?: boolean;
  /** Removes what a visitor of the demo saved in this browser. */
  resetDemo?: () => Promise<void>;
}

type OpeningReason = "absent" | "invalid" | "storage";

const OPENING_FAILED: Readonly<Record<OpeningReason, { readonly title: string; readonly text: string }>> = {
  absent: { title: "There is no site to edit yet", text: "The site of this project has not been generated. Generate it from its source, then try again." },
  invalid: { title: "The site could not be opened", text: "What its source generated has an error. Fix the source, generate the site again, then try again." },
  storage: { title: "The project could not be opened", text: "Its data could not be read. Everything saved so far is still there." },
};

/** What the window holds under the bar. `key` changes exactly when that must be mounted anew. */
interface View {
  readonly key: string;
  readonly kind: "opening" | "opening-failed" | "broken-link" | "unknown-page" | "editor";
}

const address = () => window.location.pathname + window.location.search + window.location.hash;
const pathOf = (location: string) => new URL(location, window.location.origin).pathname;

/** One read model for every part of the editor, search included; it reads nothing until the first of them starts it. */
function readSite(providers: ProductionProviderIntegration, hostedDemo: boolean): SiteData {
  const { catalog, manifest } = providers.componentProvider;
  return createSiteData({
    source: providers, catalog, manifest, presentation: hostPresentation,
    // A demo opens a new workspace on every load, so its unsaved edits belong to the project.
    draftScope: (project) => (hostedDemo ? `demo:${project.id}` : providers.workspace.id ?? project.id),
  });
}

/** Whether the project has the provider a link names. */
function providerKnown(providers: ProductionProviderIntegration, target: RouteIntent): boolean {
  if (!("providerId" in target)) return true;
  const { contentProviders, compositionProviders, mappingProviders, assetProvider, sitemapProvider } = providers;
  const known = { content: contentProviders, composer: compositionProviders, mapping: mappingProviders, assets: assetProvider ? [assetProvider] : [], sitemapper: [sitemapProvider] }[target.route];
  return known.some(({ descriptor }) => descriptor?.id === target.providerId);
}

export function App({ themeController, integration, hostedDemo = false, resetDemo }: AppProps = {}): Child {
  if (domainProviderConfig?.sourceOwned && sourceRecoveryBlocked(() => window.localStorage, window.location.origin, domainProviderConfig.sourceWorkspaceId)) {
    return <div class="cms-app"><MessagePage title="Editing is paused in this browser">
      <p role="alert">An earlier version of the editor stopped before it finished saving a change, and this browser still holds that change. To go on, open the editor in another browser or a private window. Nothing here is deleted.</p>
    </MessagePage></div>;
  }
  const scope = getScope();
  const ownedThemeController = themeController ? null : createThemeController(bootstrapTheme());
  const activeThemeController = themeController ?? ownedThemeController!;
  const themeSnapshot = storeSignal(scope, {
    getSnapshot: () => activeThemeController.getSnapshot(),
    subscribe: (listener) => activeThemeController.subscribe(() => listener()),
  });
  const frame = createFrameState(scope);
  const providers = signal(integration ?? createProductionProviderIntegration());
  const site = signal(readSite(providers.value, hostedDemo));
  scope.onCleanup(() => { ownedThemeController?.dispose(); site.value.dispose(); });

  // --- Opening the project ----------------------------------------------------
  const ready = signal(false);
  const openingReason = signal<OpeningReason | null>(null);
  const error = signal<string | null>(null);
  const busy = signal(false);
  const openingFailed = (cause: unknown) => batch(() => {
    openingReason.value = cause instanceof ProviderIntegrationError ? cause.sourceReason ?? "storage" : "storage";
    error.value = cause instanceof Error ? cause.message : null;
  });
  scope.effect(() => {
    const current = providers.value;
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    batch(() => { ready.value = false; openingReason.value = null; });
    // Another tab's coordination round refuses this tab until it settles; that
    // is a wait, not a failed open, so keep the healthy opening state meanwhile.
    const failed = (cause: unknown) => {
      if (!live) return;
      if (isCoordinationBusy(cause) && Date.now() - started < OPENING_BUSY_DEADLINE_MS) timer = setTimeout(() => attempt(() => current.initialization.retry()), OPENING_BUSY_RETRY_MS);
      else openingFailed(cause);
    };
    const attempt = (open: () => ReturnType<typeof current.initialization.initialize>) => void open().then((result) => {
      if (!live) return;
      if (result.status === "ready") ready.value = true;
      else failed(result.error);
    }).catch(failed);
    attempt(() => current.initialization.initialize());
    return () => { live = false; clearTimeout(timer); };
  });
  const retry = async () => {
    batch(() => { busy.value = true; error.value = null; });
    try { const result = await providers.value.initialization.retry(); if (result.status !== "ready") throw result.error; ready.value = true; }
    catch (cause) { openingFailed(cause); }
    finally { busy.value = false; }
  };
  let replacing = false;
  /** Starts from the source again and leaves the data that could not be read where it is. */
  const openFreshCopy = async () => {
    if (busy.value) return;
    replacing = true;
    batch(() => { busy.value = true; error.value = null; });
    try {
      const replacement = await providers.value.workspace.reset();
      if (scope.abortSignal.aborted) return;
      const previous = site.value;
      batch(() => { site.value = readSite(replacement, hostedDemo); providers.value = replacement; });
      previous.dispose();
    } catch (cause) { error.value = cause instanceof Error ? cause.message : "A fresh copy could not be opened."; }
    finally { replacing = false; busy.value = false; }
  };

  // --- The address --------------------------------------------------------------
  const location = signal(address());
  const serverRestarted = signal(false);
  const focusDestination = () => requestAnimationFrame(() => document.getElementById("workspace-destination")?.focus());
  /** Nothing has to be waited for: what is being typed is kept, and uploads go on. */
  const navigate = (href: string) => {
    const { pathname, search, hash } = new URL(href, window.location.href);
    const next = pathname + search + hash;
    if (next !== location.value) { window.history.pushState(null, "", next); location.value = next; }
    focusDestination();
  };
  scope.onActivate(() => {
    const follow = () => {
      const stays = isStudioPath(pathOf(location.value)) && isStudioPath(window.location.pathname);
      location.value = address();
      if (!stays) focusDestination();
    };
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor || anchor.target || anchor.hasAttribute("download") || anchor.getAttribute("aria-disabled") === "true") return;
      const url = new URL(anchor.href);
      // `/site*` and `/website-preview*` are documents of their own.
      if (url.origin !== window.location.origin || !isStudioPath(url.pathname)) return;
      event.preventDefault();
      navigate(url.href);
    };
    const warn = (event: BeforeUnloadEvent) => { if (providers.value.sessions.hasPending || replacing) event.preventDefault(); };
    const stale = () => { serverRestarted.value = true; };
    window.addEventListener("popstate", follow);
    window.addEventListener("workspace-route-selection", follow);
    document.addEventListener("click", click);
    window.addEventListener("beforeunload", warn);
    window.addEventListener("native-authoring-stale", stale);
    return () => {
      window.removeEventListener("popstate", follow);
      window.removeEventListener("workspace-route-selection", follow);
      document.removeEventListener("click", click);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("native-authoring-stale", stale);
    };
  });

  // --- What other tabs and the local server learn about this one -----------------
  scope.effect(() => {
    const { sessions } = providers.value;
    return attachNativeAuthoringState(() => sessions.hasPending || replacing, async () => !replacing && (await sessions.flush()).status === "ready");
  });
  // The id is undefined until the project has opened, and nothing is published until then.
  const workspaceId = computed(() => { void ready.value; return providers.value.workspace.id; });
  scope.effect(() => {
    const { sessions } = providers.value;
    return publishPendingState({ workspaceId: workspaceId.value, getPending: () => sessions.hasPending, subscribe: (listener) => sessions.subscribe(listener) });
  });

  const view = computed((): View => {
    const shown = (kind: View["kind"], own = "") => ({ key: `${workspaceId.value ?? ""}:${kind}:${own}`, kind });
    if (!ready.value) return openingReason.value === null ? shown("opening") : shown("opening-failed", openingReason.value);
    const intent = parseIntent(location.value);
    if (intent.status === "invalid" || (intent.status === "matched" && !providerKnown(providers.value, intent.intent))) return shown("broken-link");
    // The editor follows the address by itself, so the preview and what is being typed survive a change of it.
    return shown(isStudioPath(pathOf(location.value)) ? "editor" : "unknown-page");
  });

  function OpeningFailed({ reason }: { reason: OpeningReason }): Child {
    // A project that is generated from source has nothing to start over from but that source.
    const replaceable = reason === "storage" && !domainProviderConfig?.sourceOwned;
    return <MessagePage title={OPENING_FAILED[reason].title}
      detail={reason === "absent" ? null : <Show when={computed(() => Boolean(error.value))}>{() => <p class="cms-message__detail" role="alert">{error}</p>}</Show>}
      actions={<>
        <Button variant="primary" busy={busy} on:click={() => void retry()}>Try again</Button>
        {replaceable ? <Button disabled={busy} on:click={() => void openFreshCopy()}>Open a fresh copy</Button> : null}
      </>}>
      <p>{OPENING_FAILED[reason].text}</p>
      {replaceable ? <p>A fresh copy starts from the site as its source defines it. The current data is kept.</p> : null}
    </MessagePage>;
  }

  const startDemoOver = async (reset: () => Promise<void>) => {
    try { await reset(); } catch (cause) { return cause instanceof Error ? cause.message : "The demo could not be reset."; }
    site.value.drafts.discardAll();
    window.location.assign("/");
    return null;
  };

  const toSitemap = () => <a class="cms-act cms-btn cms-btn--primary" href="/sitemapper">Open the sitemap</a>;

  /** It reads the providers once: other providers mount it anew. */
  function Destination({ kind }: { kind: View["kind"] }): Child {
    switch (kind) {
      case "opening": return <MessagePage busy title="Opening the project…" />;
      case "opening-failed": return <OpeningFailed reason={openingReason.value ?? "storage"} />;
      case "broken-link": return <MessagePage title="This link does not work" actions={toSitemap()}><p>It points to something this project does not have, or part of the link is missing.</p></MessagePage>;
      case "unknown-page": return <MessagePage title="Page not found" actions={toSitemap()}><p>The editor has no page at this address.</p></MessagePage>;
      case "editor": return <Studio services={{ integration: providers.value, frame, site: site.value }} location={location} hostedDemo={hostedDemo} />;
    }
  }

  return (
    <Shell path={location} themeController={activeThemeController} themeSnapshot={themeSnapshot} frame={frame} site={computed(() => (ready.value ? site.value : null))}
      navigate={navigate} restarted={serverRestarted} hostedDemo={hostedDemo} {...(resetDemo ? { resetDemo: () => startDemoOver(resetDemo) } : {})} {...(providers.value.account ? { account: providers.value.account } : {})}>
      <Keyed value={view} by={({ key }) => key}>{({ value }) => <div class="cms-route-content"><Destination kind={value.kind} /></div>}</Keyed>
    </Shell>
  );
}
