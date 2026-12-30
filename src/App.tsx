// First: it brings the base stylesheets, and the sheets of all other modules come after them.
import { OpeningProject } from "./app/opening";
import { domainProviderConfig } from "virtual:composer-domain-providers";
import { batch, computed, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { insidePage } from "./shared/admin-pages";
import type { AdminRegistry } from "./app/admin-pages/contract";
import { installedAdminPages } from "./app/admin-pages/installed";
import { AdminPage } from "./app/admin-pages/page";
import { navigationFor } from "./app/destinations";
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
import { Keyed, storeSignal } from "./runtime";
import { publishPendingState } from "./shared/pending-broadcast";
import { bootstrapTheme, createThemeController, type ThemeController } from "./theme/theme";

export interface AppProps {
  /** Main bootstrapping supplies the already-observing controller. */
  themeController?: ThemeController;
  integration?: ProductionProviderIntegration;
  hostedDemo?: boolean;
  adminPages?: AdminRegistry;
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
  readonly kind: "opening" | "opening-failed" | "broken-link" | "unknown-page" | "admin" | "editor";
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

export function App({ adminPages = installedAdminPages, themeController, integration, hostedDemo = false, resetDemo }: AppProps = {}): Child {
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
    let live = true;
    batch(() => { ready.value = false; openingReason.value = null; });
    current.initialization.initialize().then((result) => {
      if (result.status === "error") throw result.error;
      if (live) ready.value = true;
    }).catch((cause: unknown) => { if (live) openingFailed(cause); });
    return () => { live = false; };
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
  let focusFrame = 0;
  const focusDestination = () => {
    cancelAnimationFrame(focusFrame);
    focusFrame = requestAnimationFrame(() => document.getElementById("workspace-destination")?.focus());
  };
  scope.onCleanup(() => cancelAnimationFrame(focusFrame));
  const navigation = navigationFor(adminPages?.pages);
  const pageAt = (pathname: string) => adminPages?.pages.find(page => insidePage(pathname, page.prefix));
  if (adminPages) scope.effect(() => {
    if (pageAt(pathOf(location.value))) { frame.full.value = false; frame.drawer.value = false; }
  });
  let dirty = false;
  const canLeave = () => !dirty || window.confirm("Discard unsaved changes and leave this page?");
  // Preserve the history entry on cancellation, including when Back skips several routes.
  const index = () => window.navigation?.currentEntry?.index ?? history.state?.composerIndex;
  let position = index() ?? 0;
  if (adminPages && index() === undefined) history.replaceState({ ...history.state, composerIndex: position }, "");
  const navigate = (href: string) => {
    const { origin, pathname, search, hash } = new URL(href, window.location.href);
    if (origin !== window.location.origin || (!isStudioPath(pathname) && !pageAt(pathname))) return false;
    const next = pathname + search + hash;
    if (next !== location.value) {
      if (!canLeave()) return false;
      history.pushState(adminPages ? { composerIndex: ++position } : null, "", next);
      position = index() ?? position;
      location.value = next;
    }
    focusDestination();
    return true;
  };
  scope.onActivate(() => {
    const follow = () => {
      if (address() === location.value) return;
      if (!canLeave()) {
        const delta = position - index();
        if (delta) history.go(delta);
        else history.pushState({ composerIndex: position }, "", location.value);
        return;
      }
      position = index() ?? position + 1;
      if (adminPages && index() === undefined) history.replaceState({ ...history.state, composerIndex: position }, "");
      const stays = isStudioPath(pathOf(location.value)) && isStudioPath(window.location.pathname);
      location.value = address();
      if (!stays) focusDestination();
    };
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const anchor = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && node.hasAttribute("href"));
      if (!anchor || anchor.target || anchor.hasAttribute("download") || anchor.getAttribute("aria-disabled") === "true") return;
      const url = new URL(anchor.href);
      // `/site*` and `/website-preview*` are documents of their own.
      if (url.origin !== window.location.origin || (!isStudioPath(url.pathname) && !pageAt(url.pathname))) return;
      event.preventDefault();
      navigate(url.href);
    };
    const warn = (event: BeforeUnloadEvent) => { if (dirty || providers.value.sessions.hasPending || replacing) event.preventDefault(); };
    window.addEventListener("popstate", follow);
    window.addEventListener("workspace-route-selection", follow);
    document.addEventListener("click", click);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("popstate", follow);
      window.removeEventListener("workspace-route-selection", follow);
      document.removeEventListener("click", click);
      window.removeEventListener("beforeunload", warn);
    };
  });

  // --- What other tabs learn about this one ---------------------------------------
  // The id is undefined until the project has opened, and nothing is published until then.
  const workspaceId = computed(() => { void ready.value; return providers.value.workspace.id; });
  scope.effect(() => {
    const { sessions } = providers.value;
    return publishPendingState({ workspaceId: workspaceId.value, getPending: () => sessions.hasPending, subscribe: (listener) => sessions.subscribe(listener) });
  });

  const view = computed((): View => {
    const shown = (kind: View["kind"], own = "") => ({ key: `${workspaceId.value ?? ""}:${kind}:${own}`, kind });
    if (!ready.value) return openingReason.value === null ? shown("opening") : shown("opening-failed", openingReason.value);
    if (pageAt(pathOf(location.value))) return shown("admin", location.value);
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
      case "opening": return <OpeningProject />;
      case "opening-failed": return <OpeningFailed reason={openingReason.value ?? "storage"} />;
      case "broken-link": return <MessagePage title="This link does not work" actions={toSitemap()}><p>It points to something this project does not have, or part of the link is missing.</p></MessagePage>;
      case "unknown-page": return <MessagePage title="Page not found" actions={toSitemap()}><p>The editor has no page at this address.</p></MessagePage>;
      case "admin": return <AdminPage page={pageAt(pathOf(location.value))!} send={adminPages!.send}
        url={new URL(location.value, window.location.origin)} theme={activeThemeController}
        navigate={navigate} setUnsaved={value => { dirty = value; }} />;
      case "editor": return <Studio services={{ integration: providers.value, frame, site: site.value }} location={location} hostedDemo={hostedDemo} />;
    }
  }

  return (
    <Shell navigation={navigation} path={location} themeController={activeThemeController} themeSnapshot={themeSnapshot} frame={frame} site={computed(() => (ready.value ? site.value : null))}
      navigate={navigate} hostedDemo={hostedDemo} {...(resetDemo ? { resetDemo: () => startDemoOver(resetDemo) } : {})} {...(providers.value.account ? { account: providers.value.account } : {})}>
      <Keyed value={view} by={({ key }) => key}>{({ value }) => <div class="cms-route-content"><Destination kind={value.kind} /></div>}</Keyed>
    </Shell>
  );
}
