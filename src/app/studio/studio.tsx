import { computed, getScope, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../components/icons/line-icon";
import { distinct } from "../../components/reactive";
import { Button } from "../../components/ui";
import { AssetPicker } from "../../features/assets/asset-picker";
import { takesFiles } from "../../features/assets/library";
import type { ContentAssetPickerRequest } from "../../features/content/asset-use-card";
import { readAssetCatalog } from "../../features/content/field-services";
import { loadMarkdownSource } from "../../features/content/load-markdown-source";
import type { ValueControlContext } from "../../features/content/value-control";
import { Keyed } from "../../runtime";
import { bindDocumentTitle } from "../document-title";
import type { EditorLabels } from "../editor-locale";
import { Split } from "../frame/split";
import { TitleBar } from "../frame/title-bar";
import { WorkspaceFrame } from "../frame/workspace-frame";
import { IconButton } from "../frame/controls";
import { hostPresentation } from "../host-presentation";
import { OpeningProject } from "../opening";
import type { ProductionProviderIntegration } from "../provider-integration";
import { SearchDialog } from "../search/search-dialog";
import type { AppServices } from "../services";
import { AssetBrowser } from "./assets/asset-browser";
import { EditImageDialog, FileDetailsDialog, FolderDialog, MoveFilesDialog, UseFileDialog, ViewFileDialog } from "./assets/asset-dialogs";
import { createAssetsState, type AssetsState } from "./assets/assets-state";
import { ContentList } from "./content-list";
import type { EntryStore } from "./entry-actions";
import { EntryEditor } from "./entry-editor";
import { AiDialog, ClashDialog, HistoryDialog, PlacesDialog, RelationsDialog, ValuesDialog } from "./entry-dialogs";
import { choiceNames } from "./entry-links";
import { typeKey } from "./entry-refs";
import type { FloatBox } from "./float-box";
import { FloatEditor } from "./float-editor";
import { bindStudioKeys } from "./hotkeys";
import { bindMapCommands } from "./map/map-commands";
import { MapView } from "./map/map-view";
import { MarkLabelsDialog } from "./map/mark-labels-dialog";
import { RequestDialog, RequestsDialog } from "./map/request-dialogs";
import { AddEntryDialog, ConfirmStep, DraftsDialog, FieldsDialog, ListOptionsDialog, NoticeDialog, TrashDialog } from "./list-dialogs";
import { MetadataCards } from "./metadata/metadata-cards";
import { MetadataForm } from "./metadata/metadata-form";
import { TemplateDialog } from "./metadata/template-dialog";
import { PageContent } from "./page-content";
import { PAGE_PANEL, PageTabs } from "./page-tabs";
import { PublishDialog } from "./publish-dialog";
import { RULE_ICONS, RULE_TEXTS, RuleView } from "./rules/rule-view";
import { LivePreview } from "./preview/live-preview";
import { StudioRail } from "./rail";
import { MoveTypeDialog, TypeOrderDialog } from "./rail-dialogs";
import { StructureView } from "./structure/structure-view";
import { createStudioState, type StudioState } from "./studio-state";
import { createTypeOrder } from "./type-order";
import { typeIcon } from "./type-list";

export interface StudioProps {
  services: AppServices;
  location: ReadonlySignal<string>;
  hostedDemo?: boolean;
}

const count = (amount: number, one: string, many: string) => `${amount} ${amount === 1 ? one : many}`;

/** Every part of the editor: the lists, the one thing being edited and the page's preview. */
export function Studio({ services: { integration, site, frame }, location, hostedDemo = false }: StudioProps): Child {
  const scope = getScope();
  const { contentProviders, assetProvider, publishing } = integration;
  const entryStore = (providerId: string): EntryStore | undefined => contentProviders.find((provider) => provider.descriptor.id === providerId)?.store;
  site.start();
  const studio = createStudioState({ scope, site, frame, location, presentation: hostPresentation, order: createTypeOrder(), store: entryStore, hostedDemo, publishing });
  const assets = assetProvider ? createAssetsState({ scope, studio, provider: assetProvider, integration }) : null;
  const context: ValueControlContext = {
    services: {
      references: ({ providerId, recordId }) => {
        const at = site.index.value;
        if (!at) return [];
        return [...choiceNames(at, at.type(typeKey(providerId, recordId))?.entries ?? [])].map(([key, label]) => { const { ref, state } = at.entry(key)!; return { ref, label, draft: state === "draft" }; });
      },
      assetAssets: (selected) => readAssetCatalog(assetProvider, selected),
    },
    ...(assets ? { renderAssetPicker: (request: ContentAssetPickerRequest) => <AssetPicker library={assets.library} files={assets.files} refresh={assets.refresh} {...request} /> } : {}),
    upload: assetProvider !== undefined && takesFiles(assetProvider),
    notify: frame.notify,
  };
  const project = computed(() => site.saved.value?.name ?? "");
  const inAssets = computed(() => studio.mode.value === "assets");
  const heading = computed((): { title: string; detail: string; icon?: LineIconName } => {
    if (inAssets.value) return { title: "Assets", detail: assets && assets.library.state.value.phase !== "reading" ? count(assets.count("all") ?? 0, "file", "files") : "" };
    if (studio.mode.value === "rules") {
      const rule = studio.rule.value;
      return rule ? { title: rule.name, detail: RULE_TEXTS[rule.kind], icon: RULE_ICONS[rule.kind] } : { title: "Content rules", detail: "", icon: "git-fork" };
    }
    if (studio.mode.value !== "content") return { title: studio.page.value?.title ?? "", detail: studio.page.value?.address ?? "" };
    const type = studio.type.value;
    if (!type) return { title: "", detail: "", icon: "list" };
    return { title: type.name, detail: type.single ? "Single entry" : count(type.entries.length, "entry", "entries"), icon: typeIcon(type) };
  });
  const title = computed(() => heading.value.title);
  const float = signal<FloatBox | null>(null);
  const map = computed(() => studio.mode.value === "sitemap" && studio.view.value === "map" && studio.entryKey.value === null && !frame.full.value);
  const cards = computed(() => studio.mode.value === "sitemap" && studio.view.value === "metadata" && studio.entryKey.value === null && !frame.full.value);
  bindDocumentTitle(scope, () => [title.value, project.value]);
  bindStudioKeys(scope, studio, assets);
  bindMapCommands(scope, studio);
  const read = computed(() => site.index.value !== null);
  // Loaded in a quiet moment, so that a Markdown field finds its editor also after a deploy or without a connection.
  const standing = distinct(scope, () => read.value);
  scope.effect(() => {
    if (!standing.value) return;
    const timer = setTimeout(() => void loadMarkdownSource().catch(() => undefined), 2000);
    return () => clearTimeout(timer);
  });
  // Behind Assets the page stays as it is, so coming back does not load it again.
  let drawn = false;
  const panes = computed(() => { drawn ||= read.value && !inAssets.value; return drawn; });
  // Before that the lists of pages and entries would count nothing, as if the project were empty. The files need none of it.
  const open = computed(() => read.value || inAssets.value || site.phase.value === "failed");
  return <Show when={open} fallback={() => <OpeningProject labels={frame.labels} />}>{() => (
    <WorkspaceFrame frame={frame} project={project} rail={<StudioRail studio={studio} assets={assets} />}>
      <Show when={computed(() => read.value || inAssets.value)} fallback={() => <NotRead site={site} labels={frame.labels} />}>{() => <>
        <Keyed value={heading} by={(value) => String(value.icon !== undefined)}>{(shown) => (
          <TitleBar frame={frame} title={title} detail={computed(() => shown.value.detail)} {...(shown.value.icon ? { icon: computed(() => shown.value.icon ?? "list") } : {})}>
            <Show when={inAssets} fallback={() => (
              <Button variant="primary" aria-label="Open preview" on:click={() => studio.setFull(true)}>
                <LineIcon name="scan-eye" size={18} /><span class="cms-word-wide">Open preview</span><span class="cms-word-short">Preview</span>
              </Button>
            )}>{() => (assets ? <UploadButton assets={assets} /> : null)}</Show>
          </TitleBar>
        )}</Keyed>
        <div class="cms-workspace">
          <Show when={panes}>{() => (
            <div class={computed(() => ["cms-panes", inAssets.value && "cms-panes--behind", map.value && "cms-panes--map", cards.value && "cms-panes--cards", cards.value && studio.metaPreview.value && "cms-panes--cards-alone"].filter(Boolean).join(" "))}
              style={computed(() => (frame.listWidth.value ? `--zc-list-width: ${frame.listWidth.value}` : ""))}>
              <Middle studio={studio} context={context} />
              <Split frame={frame} />
              <LivePreview studio={studio} integration={integration} float={float}>
                <Show when={cards}>{() => <MetadataCards studio={studio} context={context} />}</Show>
              </LivePreview>
            </div>
          )}</Show>
          <Show when={inAssets}>{() => (assets
            ? <AssetBrowser assets={assets} />
            : <div class="cms-no-hits"><p>This editor has no file library. Files are added where the project runs locally.</p></div>
          )}</Show>
        </div>
        <FloatEditor studio={studio} context={context} box={float} />
      </>}</Show>
      <StudioDialogs studio={studio} assets={assets} integration={integration} />
    </WorkspaceFrame>
  )}</Show>;
}

function UploadButton({ assets: { library, uploads, canAdd, browse } }: { assets: AssetsState }): Child {
  const saving = computed(() => uploads.progress.value !== null);
  const refused = computed(() => !saving.value && !canAdd() && !library.state.value.busy);
  return (
    <Button variant="primary" disabled={computed(() => saving.value || !canAdd())} title={computed(() => (refused.value ? "Files cannot be added here." : null))} on:click={browse}>
      <LineIcon name="upload" size={16} />{computed(() => (saving.value ? "Saving…" : "Upload"))}
    </Button>
  );
}

type MiddlePane = "none" | "editor" | "map" | "content-list" | "rule" | "page-content" | "page-metadata" | "page-structure" | "composition";

/** The pane beside the preview: what the rail's selection holds, or the one thing being edited. */
function Middle({ studio, context }: { studio: StudioState; context: ValueControlContext }): Child {
  const pane = computed((): MiddlePane => {
    if (studio.mode.value === "assets") return "none";
    if (studio.entryKey.value !== null && !studio.frame.full.value) return "editor";
    if (studio.mode.value === "content") return "content-list";
    if (studio.mode.value === "rules") return "rule";
    if (studio.mode.value === "compositions") return "composition";
    if (studio.view.value === "map") return "map";
    return studio.view.value === "metadata" ? "page-metadata" : studio.view.value === "structure" ? "page-structure" : "page-content";
  });
  const tabbed = computed(() => pane.value === "page-content" || pane.value === "page-metadata" || pane.value === "page-structure");
  return (
    <section class="cms-middle" aria-label="Workspace">
      <Show when={tabbed}>{() => (
        <PageTabs studio={studio}>
          <Show when={computed(() => studio.view.value === "content")}>{() => (
            <IconButton icon="search" label="Find content on this page" pressed={studio.searching} onClick={() => {
              studio.query.value = "";
              studio.searching.value = !studio.searching.value;
            }} />
          )}</Show>
          <Show when={computed(() => studio.view.value === "metadata")}>{() => <IconButton class="cms-meta-mobile" icon="eye" label="Preview metadata" onClick={() => { studio.metaPreview.value = true; }} />}</Show>
        </PageTabs>
      )}</Show>
      <Keyed value={pane} by={(value) => value}>{(value) => {
        switch (value.value) {
          case "none": return null;
          case "editor": return <EntryEditor studio={studio} context={context} />;
          case "map": return <MapView studio={studio} context={context} />;
          case "content-list": return <><h2 class="cms-sr-only">Entries</h2><ContentList studio={studio} /></>;
          case "rule": return <RuleView studio={studio} context={context} />;
          case "page-content": return <div class="cms-pane-fill" role="tabpanel" id={PAGE_PANEL} aria-labelledby="cms-tab-content"><h2 class="cms-sr-only">Content</h2><PageContent studio={studio} /></div>;
          case "page-structure": return <div class="cms-pane-fill" role="tabpanel" id={PAGE_PANEL} aria-labelledby="cms-tab-structure"><h2 class="cms-sr-only">Structure</h2><StructureView studio={studio} /></div>;
          case "composition": return <>
            <div class="cms-tabs"><h2 class="cms-tabs__title"><LineIcon name="layers" />Page composition</h2><span class="cms-spacer" /><span class="cms-locked"><LineIcon name="lock-keyhole" size={14} />Read only</span></div>
            <StructureView studio={studio} />
          </>;
          case "page-metadata": return <div class="cms-pane-fill" role="tabpanel" id={PAGE_PANEL} aria-labelledby="cms-tab-metadata"><MetadataForm studio={studio} context={context} /></div>;
        }
      }}</Keyed>
    </section>
  );
}

function NotRead({ site, labels }: { site: AppServices["site"]; labels: EditorLabels }): Child {
  const trying = signal(false);
  const again = () => { trying.value = true; void site.refresh().finally(() => { trying.value = false; }); };
  return <div class="cms-no-hits" role="alert"><p>{computed(() => site.readFailure(labels.readFailed))}</p><Button busy={trying} on:click={again}>{labels.retry}</Button></div>;
}

function StudioDialogs({ studio, assets, integration }: { studio: StudioState; assets: AssetsState | null; integration: ProductionProviderIntegration }): Child {
  const readFiles = () => readAssetCatalog(integration.assetProvider);
  return (
    <Keyed value={studio.dialog} by={(dialog) => (dialog ? JSON.stringify(dialog) : "none")}>{(dialog) => {
      const open = dialog.value;
      // An answer may open the next dialog; closing this one must leave that alone.
      const close = () => { if (studio.dialog.value === open) studio.dialog.value = null; };
      switch (open?.kind) {
        case "type-order": return <TypeOrderDialog studio={studio} onClose={close} />;
        case "move-type": return <MoveTypeDialog studio={studio} type={open.type} onClose={close} />;
        case "list-options": return <ListOptionsDialog studio={studio} type={open.type} onClose={close} />;
        case "fields": return <FieldsDialog studio={studio} type={open.type} onClose={close} />;
        case "drafts": return <DraftsDialog studio={studio} onClose={close} onReset={() => studio.actions.askResetAll()} />;
        case "publish": return studio.publishing ? <PublishDialog studio={studio} publishing={studio.publishing} onClose={close} /> : null;
        case "relations": return <RelationsDialog studio={studio} entry={open.entry} onClose={close} />;
        case "values": return <ValuesDialog studio={studio} entry={open.entry} onClose={close} />;
        case "places": return <PlacesDialog studio={studio} entry={open.entry} onClose={close} />;
        case "history": return <HistoryDialog studio={studio} entry={open.entry} readFiles={readFiles} onClose={close} />;
        case "ai": return <AiDialog studio={studio} entry={open.entry} integration={integration} onClose={close} />;
        case "clash": return <ClashDialog studio={studio} dialog={open} readFiles={readFiles} onClose={close} />;
        case "trash": return <TrashDialog studio={studio} type={open.type} onClose={close} />;
        case "add-entry": return <AddEntryDialog studio={studio} onClose={close} />;
        case "request": return <RequestDialog studio={studio} op={open.op} page={open.page} onClose={close} />;
        case "requests": return <RequestsDialog studio={studio} {...(open.copy ? { copy: true } : {})} onClose={close} />;
        case "mark-labels": return <MarkLabelsDialog studio={studio} onClose={close} />;
        case "template": return <TemplateDialog studio={studio} onClose={close} />;
        case "pages": return <SearchDialog site={studio.site} pagesOnly navigate={studio.go} openPage={(pathname) => studio.openPage(pathname)} onClose={close} />;
        case "notice": return <NoticeDialog title={open.title} message={open.message} onClose={close} />;
        case "confirm": return <ConfirmStep title={open.title} message={open.message} action={open.action} keep={open.keep ?? studio.frame.labels.keepEditing} closeLabel={studio.frame.labels.close} onConfirm={open.run} onClose={close} />;
        case "file-details": return assets && <FileDetailsDialog assets={assets} file={open.file} onClose={close} />;
        case "view-file": return assets && <ViewFileDialog assets={assets} file={open.file} version={open.version} onClose={close} />;
        case "edit-image": return assets && <EditImageDialog assets={assets} file={open.file} onClose={close} />;
        case "use-file": return assets && <UseFileDialog assets={assets} file={open.file} onClose={close} />;
        case "move-files": return assets && <MoveFilesDialog assets={assets} files={open.files} onClose={close} />;
        case "folder": return assets && <FolderDialog assets={assets} folder={open.folder} parent={open.parent} onClose={close} />;
        case undefined: return null;
      }
    }}</Keyed>
  );
}
