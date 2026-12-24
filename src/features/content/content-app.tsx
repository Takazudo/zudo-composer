import { fixedEntries } from "./fixed-entry";
import { OccurrenceEditor, type FieldSelection } from "./occurrence-editor";
import { domainProviderConfig } from "virtual:composer-domain-providers";
import { PersonalModelList } from "./personal-model-list";
import { computed, getScope, Show, signal } from "@takazudo/zfb/zudo-react";
import { bindBreadcrumb, type BreadcrumbItem, type EditorStatus } from "../../app/chrome-context";
import { encodeContentValuePath, formatIntent, notifyRouteSelection, parseIntent } from "../../app/route-intents";
import type { AppServices } from "../../app/services";
import { createEditorChrome, createEditorRails, EditorBody, EditorChrome, RecordTitle, readEditorCollapsed, writeEditorCollapsed } from "../../components/editor-chrome";
import { CheckCircleIcon, CheckIcon, EyeIcon, WarningIcon } from "../../components/icons";
import { createLibraryConfirm } from "../../components/library-page";
import { ConfirmDialog } from "../../components/overlay";
import { Rebuild } from "../../components/rebuild";
import { Banner, Button, Chip, EmptyState, Pane, PaneBody, PaneHeader, PaneTabs, StatusChip } from "../../components/ui";
import type { ContentProvider, ContentSnapshot } from "../../content";
import { Keyed } from "../../runtime";
import type { ComposerComponentProvider } from "../composer/component-provider";
import { ContentEntryAuthor } from "./content-author";
import { ContentEntriesWorkspace, ContentRawView, ContentUsedByView } from "./content-workspace";
import { ContentPreviewPane } from "./content-preview-pane";
import { createContentAuthoringController, type ContentAuthoringController, type ContentSaveStatus } from "./controller";
import { contentEntryLabel, contentEntryTitleField } from "./presentation";
import type { ContentPreviewSource } from "./preview-source";
import { controllerState } from "./reactive-draft";
import type { ContentAssetPickerRenderer } from "./structured-field-editor";
import { keyedBy } from "../../components/reactive";

export interface ContentRouteContentProps {
  provider: ContentProvider;
  controller?: ContentAuthoringController;
  componentProvider?: ComposerComponentProvider;
  createPreviewSource?: () => ContentPreviewSource;
  renderAssetPicker?: ContentAssetPickerRenderer;
  assetPickerCapabilities?: { upload: boolean };
  loadActivatedBaseline?: () => Promise<readonly ContentSnapshot[]>;
  /** The shell's services; without them the route runs on its own provider, unpublished. */
  services?: AppServices;
}

/** Names the persisted rail geometry: one Content editor, not one per record. */
const CONTENT_EDITOR_KEY = "content";
const CONTENT_ROUTE = "/content";


/** The save queue's vocabulary, translated into the chrome's four states. */
function statusOf(status: ContentSaveStatus, detail: string, onRetry: () => void): EditorStatus | null {
  switch (status) {
    case "pristine": return null;
    case "saved": return { state: "saved" };
    case "saving": return { state: "saving" };
    case "error": return { state: "failed", detail, onRetry };
    case "dirty": return { state: "unsaved" };
  }
}

function contentHref(providerId: string, modelId: string, entryId?: string, viewId?: string | null, selection?: { fieldId: string; valuePath?: readonly (string | number)[] } | null): string {
  return formatIntent({ route: "content", providerId, modelId, ...(entryId ? { entryId } : {}), ...(viewId ? { viewId } : {}), ...(selection ? selection : {}) });
}

/**
 * The Content route on the shared editor chrome.
 *
 * The navigator IS the library — there is no separate listing page — so the
 * whole route is one editor: models and their Entries on the left, the author
 * in the middle, and what the draft renders as on the right. Save state is
 * published through `bindEditorStatus` rather than drawn here, because autosave
 * remains authoritative and the app chrome owns where its state is shown.
 */
export function ContentApp({ provider, controller: supplied, componentProvider, createPreviewSource, renderAssetPicker, assetPickerCapabilities, loadActivatedBaseline, services }: ContentRouteContentProps) {
  const scope = getScope();
  const integration = services?.workspace.integration;
  const controller = supplied ?? createContentAuthoringController(provider, { sourceOwned: domainProviderConfig?.sourceOwned === true, providers: integration?.contentProviders, assetProvider: integration?.assetProvider, loadActivatedBaseline });
  const state = controllerState(scope, controller);
  const fixed = signal<ReadonlyMap<string, string>>(new Map());
  const actionError = signal<string | null>(null);
  const intentError = signal<string | null>(null);
  const error = computed(() => [actionError.value, intentError.value].filter(Boolean).join(" ") || null);
  const notice = signal<string | null>(null);
  const occurrence = signal<FieldSelection | null>(null);
  const owner = computed(() => JSON.stringify([provider.descriptor.id, state.value.model?.id, state.value.entry?.id]));
  scope.effect(() => {
    if (occurrence.value && occurrence.value.owner !== owner.value) occurrence.value = null;
  });
  const entryTab = signal<"fields" | "raw" | "used-by">("fields");
  const deepSelection = signal<{ fieldId: string; valuePath?: readonly (string | number)[] } | null>(null);
  const inspectorCollapsed = signal(readEditorCollapsed(CONTENT_EDITOR_KEY).insp);
  const confirm = createLibraryConfirm();

  scope.onActivate(() => {
    if (controller.state.phase === "idle") void controller.initialize();
    if (!integration) return undefined;
    void integration.getCurrentSiteProject({ flushSessions: false }).then(result => {
      if (!scope.abortSignal.aborted && result.status === "ready") {
        fixed.value = fixedEntries(result.project, provider.descriptor.id, domainProviderConfig?.createLimits);
      }
    }).catch(() => { /* Without a verified projection, keep ordinary list navigation. */ });
    const session = integration.sessions.register({ feature: "Content", providerId: provider.descriptor.id, workspaceId: integration.workspace.id }, { flush: () => controller.flushSessions(), retry: () => controller.retrySave() });
    let model = controller.state.model, entry = controller.state.entry;
    const unsubscribe = controller.subscribe((next) => {
      if (model !== next.model || entry !== next.entry) { model = next.model; entry = next.entry; session.changed(); }
    });
    return () => { unsubscribe(); session.detach(); };
  });

  const run = (action: () => void | Promise<void>) => {
    const fail = (reason: unknown) => { if (!scope.abortSignal.aborted) actionError.value = reason instanceof Error ? reason.message : "Content action failed."; };
    actionError.value = null;
    notice.value = null;
    try { void Promise.resolve(action()).catch(fail); } catch (reason) { fail(reason); }
  };

  // `/content?model=&entry=` opens what it names, once, and only after the
  // library is loaded — `openModel` reads through the store the initialization
  // just prepared. A malformed link is reported rather than silently opening
  // the bare route.
  let appliedIntent = false;
  const intentAccepted = signal(false);
  const acceptVisibleSelection = () => {
    if (!controller.state.model) return;
    if (!intentAccepted.value) controller.selectView(null);
    deepSelection.value = null; intentError.value = null; actionError.value = null; intentAccepted.value = true;
  };
  scope.effect(() => {
    if (appliedIntent || state.value.phase !== "ready") return;
    appliedIntent = true;
    const outcome = parseIntent();
    if (outcome.status === "invalid") { intentError.value = outcome.message; return; }
    if (outcome.status !== "matched" || outcome.intent.route !== "content") { intentAccepted.value = true; return; }
    const intent = outcome.intent;
    if (intent.providerId !== provider.descriptor.id) { intentError.value = "The requested Content provider is unavailable."; return; }
    void (async () => {
      await controller.openModel(intent.modelId);
      controller.selectView(intent.viewId ?? null);
      if (intent.entryId !== undefined) await controller.openEntry(intent.entryId);
      if (scope.abortSignal.aborted) return;
      if (intent.fieldId !== undefined) { controller.selectView(null); entryTab.value = "fields"; deepSelection.value = { fieldId: intent.fieldId, ...(intent.valuePath ? { valuePath: intent.valuePath } : {}) }; }
      intentAccepted.value = true;
    })().catch((cause: unknown) => { if (!scope.abortSignal.aborted) intentError.value = cause instanceof Error ? cause.message : "The Content link could not be opened."; });
  });

  // The address bar follows the selection, so a copied URL opens what the
  // author is looking at. `replaceState` keeps it out of the history stack —
  // choosing a record is not a navigation.
  let lastHref: string | null = null;
  scope.effect(() => {
    const current = state.value;
    if (!intentAccepted.value || current.phase !== "ready") return;
    if (typeof window === "undefined" || typeof window.history?.replaceState !== "function") return;
    const href = current.model ? contentHref(provider.descriptor.id, current.model.id, current.entry?.id, current.viewId, current.entry ? deepSelection.value : null) : CONTENT_ROUTE;
    const key = `${href}\u0000${JSON.stringify(deepSelection.value)}`;
    if (key === lastHref) return;
    lastHref = key;
    window.history.replaceState(null, "", href);
    notifyRouteSelection();
  });

  // A deep link lands on its field once the form that holds it is mounted.
  let lastDeepKey = "";
  scope.effect(() => {
    const selection = deepSelection.value, current = state.value, tab = entryTab.value;
    if (!selection || !current.entry || tab !== "fields") { lastDeepKey = ""; return; }
    const key = JSON.stringify([selection, tab, current.entry.id, current.model?.updatedAt]);
    if (key === lastDeepKey) return;
    lastDeepKey = key;
    queueMicrotask(() => {
      if (scope.abortSignal.aborted || lastDeepKey !== key) return;
      const path = selection.valuePath ? encodeContentValuePath(selection.valuePath) : "/";
      const root = document.querySelector<HTMLElement>(`[data-content-field-id="${selection.fieldId}"]`) ?? document.getElementById(`content-entry-${selection.fieldId}`);
      const target = selection.valuePath ? root?.querySelector<HTMLElement>(`[data-content-value-path="${path}"]`) : root;
      if (!target) { intentError.value = `The requested field or structured value no longer exists. Open Fields and choose a current value.`; return; }
      intentError.value = null;
      target.scrollIntoView?.({ block: "center" });
      (target.matches("input,select,textarea,button") || target.hasAttribute("tabindex") ? target : target.querySelector<HTMLElement>("input,select,textarea,button"))?.focus();
    });
  });

  const fields = computed(() => state.value.model?.document.fields ?? []);
  const entryName = computed(() => state.value.entry ? contentEntryLabel(state.value.entry, fields.value) : "");
  const titleField = computed(() => contentEntryTitleField(fields.value));
  // Completeness is a claim about the open Entry, so it belongs beside the
  // record's own chips in the pane header rather than being re-drawn as a panel
  // at the top of the form the author is filling in.
  const missing = computed(() => state.value.entry ? controller.completeness().length : 0);

  bindBreadcrumb(scope, services?.chrome ?? null, computed<readonly BreadcrumbItem[]>(() => {
    const { model, entry } = state.value;
    return [
      { label: "Content", href: CONTENT_ROUTE },
      ...(model ? [entry ? { label: model.document.name, href: contentHref(provider.descriptor.id, model.id) } : { label: model.document.name }] : []),
      ...(entry ? [{ label: entryName.value }] : []),
    ];
  }));

  function collapseInspector(collapsed: boolean): void {
    inspectorCollapsed.value = collapsed;
    writeEditorCollapsed(CONTENT_EDITOR_KEY, "insp", collapsed);
  }

  const sourceOwned = domainProviderConfig?.sourceOwned === true;
  function confirmUnpublish(): void {
    confirm.request({
      title: "Unpublish this entry?",
      message: "The next release leaves it out. Composer refuses while a saved page, Mapping or other entry still names it. Template code that names the entry directly is not checked.",
      confirmLabel: "Unpublish",
      tone: "danger",
      onConfirm: () => run(async () => { await controller.unpublishEntry(); notice.value = "Entry unpublished. The next release leaves it out."; }),
    });
  }

  function confirmTrash(): void {
    confirm.request({
      title: "Move this entry to trash?",
      message: "It leaves the content list and can be restored from Trash with its current values. Composer refuses while a saved page, Mapping or other entry still names it.",
      confirmLabel: "Move to trash",
      tone: "danger",
      onConfirm: () => run(async () => { await controller.trashEntry(); notice.value = "Entry moved to trash."; }),
    });
  }

  function confirmStartFresh(): void {
    confirm.request({
      title: "Start fresh?",
      message: "All quarantined Content data is permanently removed. Your source records stay quarantined and are not overwritten.",
      confirmLabel: "Start fresh",
      tone: "danger",
      onConfirm: () => run(() => controller.startFresh()),
    });
  }

  const notReady = () => (
    <main class="sg-content-app sg-content-app--state" aria-busy={computed(() => state.value.phase === "loading")}>
      <Rebuild value={keyedBy(() => ({ phase: state.value.phase, message: state.value.message, recoveryMessage: state.value.recoveryMessage }), (current) => JSON.stringify(current))}>{({ phase, message, recoveryMessage }) => <>
        {phase === "error" ? (
          <EmptyState
            title="Content library unavailable"
            description={message}
            action={<Button variant="primary" on:click={() => run(() => controller.retryInitialization())}>Retry</Button>}
          />
        ) : null}
        {phase === "recovery" ? (
          <EmptyState
            title="Stored Content needs recovery"
            description={<>{recoveryMessage} Your source records are quarantined and will not be overwritten.</>}
            action={
              <>
                <Button on:click={() => run(() => controller.retryInitialization())}>Retry</Button>
                <Button variant="danger" on:click={confirmStartFresh}>Start fresh…</Button>
              </>
            }
          />
        ) : null}
        {phase === "idle" || phase === "loading" ? <p class="sg-content-loading" role="status">Loading Content library…</p> : null}
      </>}</Rebuild>
      <ConfirmDialog {...confirm.dialogProps} />
    </main>
  );

  const ready = () => {
    const chrome = createEditorChrome({ editorKey: CONTENT_EDITOR_KEY });
    let returnToPreview = false;
    getScope().effect(() => {
      if (!occurrence.value && returnToPreview) {
        returnToPreview = false;
        chrome.setActivePane("insp");
      }
    });
    const rails = createEditorRails({ chrome, navLabel: "Content", inspectorLabel: "Preview", inspectorCollapsed, onInspectorCollapsedChange: collapseInspector });
    const saveStatus = computed(() => state.value.saveStatus);
    const status = computed(() => statusOf(saveStatus.value, state.value.message, () => controller.retrySave()));
    const dirty = computed(() => saveStatus.value === "dirty" || saveStatus.value === "saving" || saveStatus.value === "error");
    const entryTitle = computed(() => { const field = titleField.value, entry = state.value.entry; const value = field && entry ? entry.values[field.id] : undefined; return typeof value === "string" ? value : ""; });
    const view = computed(() => { const { model, entry } = state.value; return !model ? "directory" : entry ? "entry" : "entries"; });
    const hasEntry = computed(() => state.value.entry !== null);

    return (
      <EditorChrome
        chrome={chrome}
        appChrome={services?.chrome ?? null}
        class="sg-content-app"
        back={{ href: CONTENT_ROUTE, label: "Back to Content" }}
        title={
            <Rebuild value={hasEntry}>{(open) => open ? (
              <RecordTitle
                value={entryTitle}
                label="Entry title"
                placeholder="Untitled Entry"
                disabled={computed(() => titleField.value === null)}
                onCommit={(next) => run(() => { const field = titleField.value; if (field) controller.updateEntryValue(field.id, next); })}
              />
            ) : (
              <span class="sg-content-title">
                <strong>{computed(() => state.value.model?.document.name ?? "Content")}</strong>
                <Rebuild value={computed(() => state.value.model)}>{(model) => model && model.document.kind !== "single"
                  ? <small>{computed(() => { const n = state.value.entryCounts[model.id] ?? 0; return n + (n === 1 ? " entry" : " entries"); })}</small>
                  : null}</Rebuild>
              </span>
            )}</Rebuild>
        }
        status={status}
        dirty={dirty}
        paneLabels={{ nav: "Content", main: "Entry", insp: "Preview" }}
        right={
          <>
            <Button
              class="cms-editor__wide-only"
              aria-pressed={computed(() => !inspectorCollapsed.value)}
              title={computed(() => (inspectorCollapsed.value ? "Preview panel is closed" : "Preview panel is open"))}
              on:click={() => collapseInspector(!inspectorCollapsed.value)}
            >
              <EyeIcon size="sm" />
              Preview
            </Button>
            <Button
              variant="primary"
              disabled={computed(() => saveStatus.value === "saved" || saveStatus.value === "pristine")}
              // Autosave stays authoritative; Save is the explicit flush for an
              // author who wants the pending write to land now.
              title={computed(() => (saveStatus.value === "pristine" ? "No changes to save" : saveStatus.value === "saved" ? "All changes saved" : "Save now"))}
              on:click={() => run(() => (saveStatus.value === "error" ? controller.retrySave() : controller.flushSessions()))}
            >
              <CheckIcon size="sm" />
              Save
            </Button>
          </>
        }
      >
        <EditorBody
          chrome={chrome}
          rails={rails}
          nav={
            <PersonalModelList project={integration?.workspace.id ?? provider.descriptor.id} state={state} fixed={fixed} open={id => run(async () => {
              await controller.openModel(id);
              const current = controller.state;
              if (current.model?.id !== id || current.modelSelectionPending) return;
              const owner = fixed.value.get(id);
              if (owner && current.entryCounts[id] === 1 && current.entries[0]?.id === owner) {
                await controller.openEntry(owner);
              } else controller.browseEntries();
              acceptVisibleSelection();
            })} />
          }
          main={
            <Pane variant="main" label="Editor">
              <PaneHeader
                title={computed(() => ({ directory: "Entries", entry: "Entry", entries: "Entries" })[view.value])}
                actions={
                  <Rebuild value={computed(() => state.value.entry ? `${state.value.publicationState}\u0000${missing.value}` : null)}>{(key) => {
                    if (key === null) return null;
                    const publicationState = state.value.publicationState, count = missing.value;
                    return <>
                      <Chip tone={publicationState === "draft" ? "plain" : publicationState === "published-pending" || publicationState === "published-baseline-unavailable" ? "warn" : "accent"}>{publicationState === "published-pending" ? "Published · pending changes" : publicationState === "published-baseline-unavailable" ? "Published · baseline unavailable" : publicationState === "published" ? "Published" : "Draft"}</Chip>
                      <StatusChip
                        class="sg-content-completeness"
                        state="custom"
                        tone={count === 0 ? "ok" : "warn"}
                        icon={count === 0 ? CheckCircleIcon : WarningIcon}
                        label={count === 0 ? "Complete" : "Incomplete draft"}
                        // Short on purpose: the header is a fixed-height row that
                        // already carries the record's own chips beside it.
                        detail={count === 0 ? undefined : `${count} missing`}
                      />
                      {sourceOwned && publicationState !== "draft" && <Button size="sm" on:click={confirmUnpublish}>Unpublish…</Button>}
                      {sourceOwned && publicationState === "draft" && controller.hasSourceTrash && <Button size="sm" on:click={confirmTrash}>Move to trash…</Button>}
                    </>;
                  }}</Rebuild>
                }
              >
                <Show when={computed(() => state.value.model !== null)}>{() => <Chip tone="plain">{computed(() => { const model = state.value.model; return model ? `${model.document.name} · ${model.document.kind === "single" ? "Single" : "List"}` : ""; })}</Chip>}</Show>
              </PaneHeader>
              <PaneBody padded>
                <Rebuild value={keyedBy(() => { const current = state.value; return error.value || current.saveStatus === "error" ? { error: error.value, saveStatus: current.saveStatus, message: current.message } : null; }, (banner) => JSON.stringify(banner))}>{(banner) => banner ? (
                  <Banner tone="err" action={banner.saveStatus === "error" ? <Button size="sm" on:click={() => controller.retrySave()}>Retry save</Button> : undefined}>
                    {banner.error ?? banner.message}
                  </Banner>
                ) : null}</Rebuild>
                <Show when={computed(() => notice.value !== null)}>{() => <Banner tone="info">{computed(() => notice.value ?? "")}</Banner>}</Show>
                <Keyed value={view} by={(kind) => kind}>{(kind) => {
                  switch (kind.value) {
                    case "directory": return <p class="sg-content-hint">Select a content type to browse entries.</p>;
                    case "entries": return <ContentEntriesWorkspace sourceLimits={domainProviderConfig?.createLimits ?? {}} state={state} controller={controller} run={run} open={(id) => run(async () => { await controller.openEntry(id); acceptVisibleSelection(); })} />;
                    case "entry": return <EntryWorkspace />;
                  }
                }}</Keyed>
              </PaneBody>
            </Pane>
          }
          inspector={
            <ContentPreviewPane
              onField={(fieldId) => {
                if (!state.value.model?.document.fields.some(field => field.id === fieldId)) return;
                controller.selectView(null);
                entryTab.value = "fields";
                returnToPreview = chrome.activePane.value === "insp";
                if (returnToPreview) chrome.setActivePane("main");
                occurrence.value = { fieldId, owner: owner.value };
              }}
              saveStatus={saveStatus}
              providerId={provider.descriptor.id}
              model={computed(() => state.value.model)}
              entry={computed(() => state.value.entry)}
              entryName={computed(() => entryName.value || "Entry")}
              componentProvider={componentProvider}
              createPreviewSource={createPreviewSource}
              rails={rails}
              integration={integration}
              assetStore={integration?.assetProvider?.store}
            />
          }
        />
        <ConfirmDialog {...confirm.dialogProps} />
      </EditorChrome>
    );
  };

  function EntryWorkspace() {
    const activeEntryTab = computed(() => entryTab.value === "fields" && state.value.viewId ? `view:${state.value.viewId}` : entryTab.value);
    const views = computed(() => JSON.stringify((state.value.model?.document.presentation?.views ?? []).map((view) => [view.id, view.label])));
    const incomingCount = computed(() => state.value.incoming.length);
    let lastEntry = state.value.entry!;
    const entry = computed(() => { const current = state.value.entry; if (current) lastEntry = current; return lastEntry; });
    let lastModel = state.value.model!;
    const model = computed(() => { const current = state.value.model; if (current) lastModel = current; return lastModel; });
    return (
      <OccurrenceEditor selection={occurrence}><div class="sg-content-entry-workspace">
        <Rebuild value={views}>{(serialized) => (
          <PaneTabs
            label="Entry workspace"
            class="sg-content-entry-tabs"
            tabs={[{ id: "fields", label: "Fields" }, { id: "raw", label: "Raw" }, { id: "used-by", label: "Used by", count: incomingCount }, ...(JSON.parse(serialized) as [string, string][]).map(([id, label]) => ({ id: `view:${id}`, label }))]}
            activeId={activeEntryTab}
            onSelect={(id) => { deepSelection.value = null; if (id.startsWith("view:")) { controller.selectView(id.slice(5)); entryTab.value = "fields"; } else { controller.selectView(null); entryTab.value = id as "fields" | "raw" | "used-by"; } }}
          />
        )}</Rebuild>
        <Keyed value={entryTab} by={(tab) => tab}>{(tab) => tab.value === "raw"
          ? <ContentRawView model={model} entry={entry} />
          : tab.value === "used-by"
            ? <ContentUsedByView state={state} controller={controller} />
            : <ContentEntryAuthor state={state} controller={controller} run={run} renderAssetPicker={renderAssetPicker} assetPickerCapabilities={assetPickerCapabilities} integration={integration} />}</Keyed>
      </div></OccurrenceEditor>
    );
  }

  return <Show when={computed(() => state.value.phase === "ready")} fallback={notReady}>{ready}</Show>;
}
