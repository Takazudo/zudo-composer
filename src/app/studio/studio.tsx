import { computed, getScope, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { Button } from "../../components/ui";
import { AssetPicker } from "../../features/assets/asset-picker";
import type { ContentAssetPickerRequest } from "../../features/content/asset-use-card";
import { readAssetCatalog } from "../../features/content/field-services";
import type { ValueControlContext } from "../../features/content/value-control";
import { Keyed } from "../../runtime";
import { bindDocumentTitle } from "../document-title";
import { Split } from "../frame/split";
import { TitleBar } from "../frame/title-bar";
import { WorkspaceFrame } from "../frame/workspace-frame";
import { IconButton } from "../frame/controls";
import { hostPresentation } from "../host-presentation";
import type { ProductionProviderIntegration } from "../provider-integration";
import { SearchDialog } from "../search/search-dialog";
import type { AppServices } from "../services";
import type { MountWorkingPreviewFrame } from "../working-page-preview";
import { ContentList } from "./content-list";
import type { EntryStore } from "./entry-actions";
import { EntryEditor } from "./entry-editor";
import { AiDialog, ClashDialog, HistoryDialog, PlacesDialog, RelationsDialog, ValuesDialog } from "./entry-dialogs";
import { typeKey } from "./entry-refs";
import type { FloatBox } from "./float-box";
import { FloatEditor } from "./float-editor";
import { bindStudioKeys } from "./hotkeys";
import { AddEntryDialog, ConfirmStep, DraftsDialog, FieldsDialog, ListOptionsDialog, TrashDialog } from "./list-dialogs";
import { MetadataCards } from "./metadata/metadata-cards";
import { MetadataForm } from "./metadata/metadata-form";
import { TemplateDialog } from "./metadata/template-dialog";
import { PageContent } from "./page-content";
import { PAGE_PANEL, PageTabs } from "./page-tabs";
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
  mountPreviewFrame?: MountWorkingPreviewFrame;
  assetPickerCapabilities?: { readonly upload: boolean };
}

/** Sitemap, Content and Compositions: one editor over one page and its preview. */
export function Studio({ services, location, hostedDemo = false, assetPickerCapabilities }: StudioProps): Child {
  const scope = getScope();
  const { site, frame } = services;
  const { contentProviders, assetProvider } = services.workspace.integration;
  const entryStore = (providerId: string): EntryStore | undefined => contentProviders.find((provider) => provider.descriptor.id === providerId)?.store;
  site.start();
  const studio = createStudioState({ scope, site, frame, location, presentation: hostPresentation, order: createTypeOrder(), store: entryStore, hostedDemo });
  const context: ValueControlContext = {
    services: {
      references: ({ providerId, recordId }) => {
        const at = site.index.value;
        return (at?.type(typeKey(providerId, recordId))?.entries ?? []).map((key) => { const { ref, title, state } = at!.entry(key)!; return { ref, label: title, draft: state === "draft" }; });
      },
      assetAssets: (selected) => readAssetCatalog(assetProvider, selected),
    },
    ...(assetProvider ? { renderAssetPicker: (request: ContentAssetPickerRequest) => <AssetPicker provider={assetProvider} {...request} /> } : {}),
    upload: assetPickerCapabilities?.upload,
  };
  const project = computed(() => site.saved.value?.name ?? "");
  const content = computed(() => studio.mode.value === "content");
  const title = computed(() => (content.value ? studio.type.value?.name : studio.page.value?.title) ?? "");
  const detail = computed(() => {
    if (!content.value) return studio.page.value?.pathname ?? "";
    const type = studio.type.value;
    return !type ? "" : type.single ? "Single entry" : `${type.entries.length} ${type.entries.length === 1 ? "entry" : "entries"}`;
  });
  const float = signal<FloatBox | null>(null);
  const cards = computed(() => studio.mode.value === "sitemap" && studio.view.value === "metadata" && studio.entryKey.value === null && !frame.full.value);
  bindDocumentTitle(scope, () => [title.value, project.value]);
  bindStudioKeys(scope, studio);
  return (
    <WorkspaceFrame frame={frame} project={project} rail={<StudioRail studio={studio} />}>
      <Show when={computed(() => site.index.value !== null)} fallback={() => <Opening site={site} />}>{() => <>
        <Keyed value={content} by={(value) => String(value)}>{() => (
          <TitleBar frame={frame} title={title} detail={detail} {...(content.value ? { icon: computed(() => typeIcon(studio.type.value ?? { single: false })) } : {})}>
            <Button variant="primary" aria-label="Open site preview" on:click={() => studio.setFull(true)}>
              <LineIcon name="scan-eye" size={18} /><span class="cms-word-wide">Open preview</span><span class="cms-word-short">Preview</span>
            </Button>
          </TitleBar>
        )}</Keyed>
        <div class={computed(() => (cards.value ? studio.metaPreview.value ? "cms-panes cms-panes--cards cms-panes--cards-alone" : "cms-panes cms-panes--cards" : "cms-panes"))}
          style={computed(() => (frame.listWidth.value ? `--zc-list-width: ${frame.listWidth.value}` : ""))}>
          <Middle studio={studio} context={context} />
          <Split frame={frame} />
          <LivePreview studio={studio} integration={services.workspace.integration} float={float}>
            <Show when={cards}>{() => <MetadataCards studio={studio} context={context} />}</Show>
          </LivePreview>
        </div>
        <FloatEditor studio={studio} context={context} box={float} />
      </>}</Show>
      <StudioDialogs studio={studio} integration={services.workspace.integration} />
    </WorkspaceFrame>
  );
}

type MiddlePane = "editor" | "content-list" | "page-content" | "page-metadata" | "page-structure" | "composition";

/** The pane beside the preview: what the rail's selection holds, or the one thing being edited. */
function Middle({ studio, context }: { studio: StudioState; context: ValueControlContext }): Child {
  const pane = computed((): MiddlePane => {
    if (studio.entryKey.value !== null && !studio.frame.full.value) return "editor";
    if (studio.mode.value === "content") return "content-list";
    if (studio.mode.value === "compositions") return "composition";
    return studio.view.value === "metadata" ? "page-metadata" : studio.view.value === "structure" ? "page-structure" : "page-content";
  });
  const tabbed = computed(() => studio.mode.value === "sitemap" && pane.value !== "editor");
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
          case "editor": return <EntryEditor studio={studio} context={context} />;
          case "content-list": return <ContentList studio={studio} />;
          case "page-content": return <div class="cms-pane-fill" role="tabpanel" id={PAGE_PANEL} aria-labelledby="cms-tab-content"><PageContent studio={studio} /></div>;
          case "page-structure": return <div class="cms-pane-fill" role="tabpanel" id={PAGE_PANEL} aria-labelledby="cms-tab-structure"><StructureView studio={studio} /></div>;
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

function Opening({ site }: { site: AppServices["site"] }): Child {
  return (
    <Show when={computed(() => site.phase.value === "failed")} fallback={() => <p class="cms-none" role="status">Reading the project…</p>}>{() => (
      <div class="cms-no-hits" role="alert"><p>{computed(() => site.error.value ?? "The project could not be read.")}</p><Button on:click={() => void site.refresh()}>Try again</Button></div>
    )}</Show>
  );
}

function StudioDialogs({ studio, integration }: { studio: StudioState; integration: ProductionProviderIntegration }): Child {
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
        case "relations": return <RelationsDialog studio={studio} entry={open.entry} onClose={close} />;
        case "values": return <ValuesDialog studio={studio} entry={open.entry} onClose={close} />;
        case "places": return <PlacesDialog studio={studio} entry={open.entry} onClose={close} />;
        case "history": return <HistoryDialog studio={studio} entry={open.entry} onClose={close} />;
        case "ai": return <AiDialog studio={studio} entry={open.entry} integration={integration} onClose={close} />;
        case "clash": return <ClashDialog studio={studio} dialog={open} onClose={close} />;
        case "trash": return <TrashDialog studio={studio} type={open.type} onClose={close} />;
        case "add-entry": return <AddEntryDialog studio={studio} onClose={close} />;
        case "template": return <TemplateDialog studio={studio} onClose={close} />;
        case "pages": return <SearchDialog site={studio.site} pagesOnly navigate={studio.go} openPage={(pathname) => studio.openPage(pathname)} onClose={close} />;
        case "confirm": return <ConfirmStep title={open.title} message={open.message} action={open.action} onConfirm={open.run} onClose={close} />;
        case undefined: return null;
      }
    }}</Keyed>
  );
}
