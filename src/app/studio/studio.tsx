import { computed, getScope, Show, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { Button } from "../../components/ui";
import { Keyed } from "../../runtime";
import { bindDocumentTitle } from "../document-title";
import { Split } from "../frame/split";
import { TitleBar } from "../frame/title-bar";
import { WorkspaceFrame } from "../frame/workspace-frame";
import { hostPresentation } from "../host-presentation";
import type { AppServices } from "../services";
import type { MountWorkingPreviewFrame } from "../working-page-preview";
import { StudioRail } from "./rail";
import { MoveTypeDialog, TypeOrderDialog } from "./rail-dialogs";
import { createStudioState, type StudioState } from "./studio-state";
import { createTypeOrder } from "./type-order";
import { typeIcon } from "./type-list";

export interface StudioProps {
  services: AppServices;
  location: ReadonlySignal<string>;
  mountPreviewFrame?: MountWorkingPreviewFrame;
  assetPickerCapabilities?: { readonly upload: boolean };
}

/** Sitemap, Content and Compositions: one editor over one page and its preview. */
export function Studio({ services, location }: StudioProps): Child {
  const scope = getScope();
  const { site, frame } = services;
  site.start();
  const studio = createStudioState({ scope, site, frame, location, presentation: hostPresentation, order: createTypeOrder() });
  const project = computed(() => site.saved.value?.name ?? "");
  const content = computed(() => studio.mode.value === "content");
  const title = computed(() => (content.value ? studio.type.value?.name : studio.page.value?.title) ?? "");
  const detail = computed(() => {
    if (!content.value) return studio.page.value?.pathname ?? "";
    const type = studio.type.value;
    return !type ? "" : type.single ? "Single entry" : `${type.entries.length} ${type.entries.length === 1 ? "entry" : "entries"}`;
  });
  bindDocumentTitle(scope, () => [title.value, project.value]);
  return (
    <WorkspaceFrame frame={frame} project={project} rail={<StudioRail studio={studio} />}>
      <Show when={computed(() => site.index.value !== null)} fallback={() => <Opening site={site} />}>{() => <>
        <Keyed value={content} by={(value) => String(value)}>{() => (
          <TitleBar frame={frame} title={title} detail={detail} {...(content.value ? { icon: computed(() => typeIcon(studio.type.value ?? { single: false })) } : {})}>
            <Button variant="primary" aria-label="Open site preview" on:click={() => { frame.full.value = true; }}>
              <LineIcon name="scan-eye" size={18} /><span class="cms-word-wide">Open preview</span><span class="cms-word-short">Preview</span>
            </Button>
          </TitleBar>
        )}</Keyed>
        <div class="cms-panes" style={computed(() => (frame.listWidth.value ? `--zc-list-width: ${frame.listWidth.value}` : ""))}>
          <section class="cms-middle" aria-label={computed(() => (content.value ? "Entries" : "Page"))} />
          <Split frame={frame} />
          <section class="cms-viewer" aria-label="Preview" />
        </div>
      </>}</Show>
      <StudioDialogs studio={studio} />
    </WorkspaceFrame>
  );
}

function Opening({ site }: { site: AppServices["site"] }): Child {
  return (
    <Show when={computed(() => site.phase.value === "failed")} fallback={() => <p class="cms-none" role="status">Reading the project…</p>}>{() => (
      <div class="cms-no-hits" role="alert"><p>{computed(() => site.error.value ?? "The project could not be read.")}</p><Button on:click={() => void site.refresh()}>Try again</Button></div>
    )}</Show>
  );
}

function StudioDialogs({ studio }: { studio: StudioState }): Child {
  const close = () => { studio.dialog.value = null; };
  return (
    <Keyed value={studio.dialog} by={(dialog) => (dialog ? JSON.stringify(dialog) : "none")}>{(dialog) => {
      const open = dialog.value;
      switch (open?.kind) {
        case "type-order": return <TypeOrderDialog studio={studio} onClose={close} />;
        case "move-type": return <MoveTypeDialog studio={studio} type={open.type} onClose={close} />;
        default: return null;
      }
    }}</Keyed>
  );
}
