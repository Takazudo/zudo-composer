import { computed, Show, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { createMenu, Menu, MenuCheckboxItem, MenuItem, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../../../components/overlay";
import { Button, CountBadge } from "../../../components/ui";
import type { ValueControlContext } from "../../../features/content/value-control";
import { IconButton } from "../../frame/controls";
import type { StudioState } from "../studio-state";
import { MapStage } from "./map-stage";
import { PageDetails } from "./page-details";
import "./map.css";

/** The whole site at a glance, in place of the page's content and its preview. */
export function MapView({ studio, context }: { studio: StudioState; context: ValueControlContext }): Child {
  const { map } = studio;
  const requests = computed(() => map.notes.requests.value.length);
  const toggleDetails = () => { map.details.value = !map.details.value; };
  return <>
    <div class="cms-map-head">
      <h2 class="cms-tabs__title"><LineIcon name="network" size={18} />Visual sitemap</h2>
      <span class="cms-locked"><LineIcon name="lock-keyhole" size={14} />Read only</span>
      <span class="cms-spacer" />
      <div class="cms-map-tools">
        <Show when={computed(() => requests.value > 0)}>{() => (
          <button type="button" class="cms-text-link" on:click={() => { studio.dialog.value = { kind: "requests" }; }}>Requests<CountBadge count={requests} /></button>
        )}</Show>
        <MapOptions studio={studio} toggleDetails={toggleDetails} />
        <IconButton class="cms-map-details" icon="panel-right" label="Page details" pressed={map.details} onClick={toggleDetails} />
      </div>
      <Button on:click={() => studio.setView("content")}><LineIcon name="list-tree" size={16} />Page view</Button>
    </div>
    <div class="cms-map-body">
      <MapStage studio={studio} />
      <Show when={map.details}>{() => <PageDetails studio={studio} readFiles={() => context.services.assetAssets()} onClose={toggleDetails} />}</Show>
    </div>
  </>;
}

/** What few readers need: a part of the site alone, folding, and the marks a review leaves. */
function MapOptions({ studio, toggleDetails }: { studio: StudioState; toggleDetails: () => void }): Child {
  const trigger: Ref<HTMLButtonElement> = { current: null };
  const menu = createMenu(trigger, { align: "end" });
  return <>
    <button type="button" class="cms-icon-btn" aria-label="Map options" title="Map options" ref={trigger} {...menu.triggerProps}><LineIcon name="settings-2" /></button>
    <Menu controller={menu} label="Map options"><OptionItems studio={studio} toggleDetails={toggleDetails} /></Menu>
  </>;
}

function OptionItems({ studio, toggleDetails }: { studio: StudioState; toggleDetails: () => void }): Child {
  const { map } = studio;
  const { notes } = map;
  const branches = map.branches.value;
  const pages = studio.site.index.value?.pages ?? [];
  return <>
    <MenuItem disabled={computed(() => map.folded.value.size === 0)} onSelect={() => map.unfoldAll()}>Unfold all branches</MenuItem>
    <MenuItem disabled={branches.length === 0} onSelect={() => map.foldAll()}>Fold all branches</MenuItem>
    <MenuCheckboxItem checked={map.minimap} onSelect={() => { map.minimap.value = !map.minimap.value; }}>Show small map</MenuCheckboxItem>
    <MenuCheckboxItem checked={map.details} onSelect={toggleDetails}>Show page details</MenuCheckboxItem>
    <MenuSeparator />
    <MenuSubmenu label="Show only" disabled={branches.length === 0}>
      <MenuRadioItem checked={computed(() => map.branch.value === undefined)} onSelect={() => map.showOnly(null)}>Every page</MenuRadioItem>
      {branches.map((branch) => <MenuRadioItem key={branch.path} checked={computed(() => map.branch.value?.pathname === branch.path)} onSelect={() => map.showOnly(branch.path)}>{`${branch.title} (${branch.pages})`}</MenuRadioItem>)}
    </MenuSubmenu>
    <MenuSubmenu label="Highlight a mark">
      <MenuRadioItem checked={computed(() => notes.highlight.value === null)} onSelect={() => { notes.highlight.value = null; }}>None</MenuRadioItem>
      {notes.marks.value.legend.map(({ color, label }) => {
        const count = pages.filter((page) => notes.marksOn(page).includes(color)).length;
        return <MenuRadioItem key={color} disabled={count === 0} checked={computed(() => notes.highlight.value === color)} onSelect={() => { notes.highlight.value = color; }}><span class="cms-mark-name"><i class="cms-mark" data-color={color} />{`${label} (${count})`}</span></MenuRadioItem>;
      })}
    </MenuSubmenu>
    <MenuSeparator />
    <MenuItem onSelect={() => { studio.dialog.value = { kind: "mark-labels" }; }}>Edit mark labels…</MenuItem>
    <MenuItem onSelect={() => { studio.dialog.value = { kind: "requests" }; }}>Requested changes…</MenuItem>
  </>;
}
