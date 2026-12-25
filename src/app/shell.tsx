import { WorkspaceSearch } from "./workspace-search";
import { currentDestination, sourceDestinations } from "./destinations";
import { CONTENT_FILE_PROVIDER_DOMAIN } from "../content/storage/file-provider";
import { computed, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { Button } from "../components/ui";
import type { NavigationModel } from "./navigation-preferences";
import type { WorkspaceServices } from "./services";
import { read, toSignal, type MaybeSignal } from "../components/reactive";
import { SearchIcon } from "../components/icons";
import type { ThemeController, ThemeSnapshot } from "../theme/theme";
import { chromeSnapshot, createChromeStore, type BreadcrumbItem, type ChromeStore } from "./chrome-context";
import { Topbar } from "./topbar";
import { documentTitle } from "./document-title";
import type { WorkspaceSummary } from "./workspace-summary";
import "./shell.css";

export interface ShellProps {
  children: Child;
  path: MaybeSignal<string>;
  themeController: ThemeController;
  themeSnapshot: MaybeSignal<ThemeSnapshot>;
  /** Feeds workspace search. Omitted where no provider graph is mounted. */
  summary?: MaybeSignal<WorkspaceSummary | undefined>;
  /**
   * The mounted workspace: its integration feeds search's model list, its
   * `navigate` takes search choices, and its `busy`/`error` show as notices.
   */
  workspace?: MaybeSignal<WorkspaceServices | null>;
  /** Start the navigation catalog once the selected workspace has opened. */
  workspaceReady?: MaybeSignal<boolean>;
  /** The store routes publish breadcrumb and save state into; the Shell renders it. */
  chrome?: ChromeStore;
}

/**
 * The application chrome: topbar with the primary navigation, then the route.
 *
 * The Shell is the only reader of the chrome store a route publishes into;
 * `App` creates that store and hands the same instance to routes as
 * `services.chrome`. `/site*` never reaches here: it is a separate visitor document.
 */
export function Shell({ children, path, themeController, themeSnapshot, summary, workspace, workspaceReady = true, chrome }: ShellProps): Child {
  const scope = getScope();
  const searching = signal(false);
  const workspaceValue = toSignal(workspace ?? null);
  const integration = computed(() => read(workspaceReady) ? workspaceValue.value?.integration : undefined);
  const summaryValue = computed(() => read(workspaceReady) ? read(summary) : undefined);
  const store = chrome ?? createChromeStore();
  const models = signal<NavigationModel[]>([]);
  let modelLoading = false;
  const modelError = signal<string | null>(null);
  const modelGeneration = signal(0);

  scope.effect(() => {
    const source = integration.value;
    models.value = [];
    modelError.value = null;
    return source?.subscribeChanges(() => { modelGeneration.value += 1; }, [CONTENT_FILE_PROVIDER_DOMAIN]);
  });
  scope.onActivate(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (document.querySelector('[role="menu"], dialog:modal, [role="dialog"]:not(dialog)')) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searching.value = true;
      }
    };
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  });
  scope.onActivate(() => {
    const resumed = () => { if (modelError.value && !modelLoading) modelGeneration.value += 1; };
    window.addEventListener("native-authoring-resumed", resumed);
    return () => window.removeEventListener("native-authoring-resumed", resumed);
  });

  scope.effect(() => {
    const source = integration.value;
    void modelGeneration.value;
    if (!source) return undefined;
    let live = true;
    modelLoading = true;
    void (async () => {
      const initialized = await source.initialization.initialize();
      if (initialized.status !== "ready") throw initialized.error;
      // One read-all instead of list-models plus one get-model per model.
      const readAll = source.contentProvider?.store.readAll;
      // A snapshot refused for one bad record falls through to the per-model path,
      // which still lists every readable model.
      const snapshot = readAll ? await readAll.call(source.contentProvider.store).catch(() => null) : null;
      if (snapshot) {
        const providerId = source.contentProvider.descriptor.id;
        if (live) { models.value = snapshot.models.map((model) => ({ providerId, modelId: model.id, label: model.document.name, kind: model.document.kind, views: model.document.presentation?.views ?? [] })); modelError.value = null; }
        return;
      }
      const catalog = await source.contentCatalog.listModels();
      const values = await Promise.allSettled(catalog.entries.map(async (entry) => {
        const result = await source.contentCatalog.resolveModel(entry.ref);
        if (result.status !== "resolved") throw new Error(`Cannot read model ${entry.summary.name}.`);
        return { providerId: entry.ref.providerId, modelId: entry.ref.recordId, label: result.record.document.name, kind: result.record.document.kind, views: result.record.document.presentation?.views ?? [] };
      }));
      if (live) {
        models.value = values.flatMap((value) => value.status === "fulfilled" ? [value.value] : []);
        modelError.value = catalog.failures.length || values.some((value) => value.status === "rejected") ? "Some Content models or providers are unavailable." : null;
      }
    })().catch((cause: unknown) => { if (live) { models.value = []; modelError.value = cause instanceof Error ? cause.message : "Content models unavailable."; } }).finally(() => { if (live) modelLoading = false; });
    return () => { live = false; };
  });

  const navigate = (href: string) => {
    const services = read(workspace);
    if (!services) { window.location.assign(href); return; }
    void services.navigate(href).then((ok) => { if (ok) requestAnimationFrame(() => document.getElementById("workspace-destination")?.focus()); });
  };
  const busy = computed(() => workspaceValue.value?.busy.value ?? false);
  const error = computed(() => workspaceValue.value?.error.value ?? null);

  return (
    <div class="app-shell cms-source-shell">
      <div class="cms-frame">
        <ShellTopbar path={path} store={store} themeController={themeController} themeSnapshot={themeSnapshot} navigationControl={<>
          <div class="cms-source-brand"><span class="cms-rail__logo" aria-hidden="true">Z</span><b>zudo-composer</b></div>
          <nav class="cms-primary" aria-label="Workspace">
            {sourceDestinations.map(({ href, label, icon: Icon }) => {
              const active = computed(() => currentDestination(read(path))?.href === href ? "page" as const : undefined);
              return <a key={href} href={href} aria-label={label} aria-current={active} title={label}>
                <Icon size="sm" /><span>{label}</span>
              </a>;
            })}
          </nav>
          <Button variant="ghost" aria-label="Search workspace" on:click={() => { searching.value = true; }}><SearchIcon size="sm" /></Button>
        </>} />
        <div class="cms-shell-main" id="workspace-destination" tabindex={-1}>
          <Show when={busy}>{() => <p role="status" class="cms-shell-notice">Waiting for workspace saves…</p>}</Show>
          <Show when={computed(() => error.value !== null && error.value !== "")}>{() => <p role="alert" class="cms-shell-notice">{error}</p>}</Show>
          {children}
        </div>
      </div>
      <WorkspaceSearch open={searching} summary={summaryValue} models={models}
        close={() => { searching.value = false; }} navigate={navigate} />
    </div>
  );
}

function ShellTopbar({
  path,
  store,
  themeController,
  themeSnapshot,
  navigationControl,
}: {
  path: MaybeSignal<string>;
  store: ChromeStore;
  themeController: ThemeController;
  themeSnapshot: MaybeSignal<ThemeSnapshot>;
  navigationControl: Child;
}): Child {
  const scope = getScope();
  const chrome = chromeSnapshot(scope, store);
  // Every route shows at least where it is; a route that publishes its own
  // trail replaces this default rather than appending to it.
  const breadcrumb = computed<readonly BreadcrumbItem[]>(() => {
    const published = chrome.value.breadcrumb;
    if (published.length > 0) return published;
    const item = currentDestination(read(path));
    return item ? [{ label: item.label }] : [{ label: "Not found" }];
  });
  // The tab title follows the same trail, so it names the route and what is open in it.
  const initialTitle = document.title;
  scope.effect(() => { document.title = documentTitle(breadcrumb.value); });
  scope.onCleanup(() => { document.title = initialTitle; });
  return (
    <Topbar
      breadcrumb={breadcrumb}
      editorStatus={computed(() => chrome.value.editorStatus)}
      themeController={themeController}
      themeSnapshot={themeSnapshot}
      navigationControl={navigationControl}
    />
  );
}
