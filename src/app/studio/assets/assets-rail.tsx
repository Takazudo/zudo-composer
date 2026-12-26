import { computed, For, getScope, Show, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../../components/icons/line-icon";
import { derive, read, type MaybeSignal } from "../../../components/reactive";
import { folderRows, SCOPE_NAMES, type FileScope } from "../../../features/assets/files";
import { IconButton } from "../../frame/controls";
import { keepInSight } from "../keep-in-sight";
import type { AssetsState } from "./assets-state";

/** The lists the library is split into, and its folders. */
export function AssetsRail({ assets }: { assets: AssetsState }): Child {
  const { provider, library, studio } = assets;
  const list: Ref<HTMLElement> = { current: null };
  const folders = derive(() => [assets.folders.value], folderRows);
  const row = (scope: FileScope, icon: LineIconName, locked = false) => <ListRow assets={assets} scope={scope} name={SCOPE_NAMES[scope]!} icon={icon} locked={locked} />;
  const folder = (scope: FileScope) => computed((): LineIconName => (assets.where.value === scope ? "folder-open" : "folder"));
  keepInSight(getScope(), list, () => assets.where.value);
  return (
    <nav ref={list} class="cms-rail-tree" aria-label="Files">
      <div class="cms-folder-label"><h2>Library</h2></div>
      {row("all", "image")}
      {row("used", "link-2")}
      {row("unused", "circle-dashed")}
      {row("trash", "archive")}
      <div class="cms-folder-label">
        <h2>Folders</h2>
        <Show when={computed(() => library.can("folders"))}>{() => <IconButton icon="plus" label="New folder" onClick={() => { studio.dialog.value = { kind: "folder" }; }} />}</Show>
      </div>
      {provider.siteFiles ? <ListRow assets={assets} scope="site" name={SCOPE_NAMES.site!} icon={folder("site")} locked /> : null}
      <ListRow assets={assets} scope="uploads" name={SCOPE_NAMES.uploads!} icon={folder("uploads")} />
      <For each={folders} by={(item) => item.folder.id}>{(item) => {
        const scope: FileScope = `folder:${item.value.folder.id}`;
        return <ListRow assets={assets} scope={scope} name={computed(() => item.value.folder.name)} icon={folder(scope)} depth={computed(() => item.value.depth)} />;
      }}</For>
    </nav>
  );
}

interface ListRowProps {
  assets: AssetsState;
  scope: FileScope;
  name: MaybeSignal<string>;
  icon: MaybeSignal<LineIconName>;
  /** Its files belong to the site's source code. */
  locked?: boolean;
  depth?: ReadonlySignal<number>;
}

function ListRow({ assets, scope, name, icon, locked = false, depth }: ListRowProps): Child {
  const selected = computed(() => assets.where.value === scope);
  return (
    <div class={computed(() => (selected.value ? "cms-page-row cms-page-row--files cms-page-row--selected" : "cms-page-row cms-page-row--files"))} style={computed(() => (depth?.value ? `padding-left: ${depth.value * 18}px` : ""))}>
      <button type="button" class="cms-page-row__main" title={name} aria-current={computed(() => (selected.value ? "true" : null))} on:click={() => assets.openScope(scope)}>
        <LineIcon name={icon} size={16} />
        <span>{computed(() => read(name))}</span>
        {locked ? <LineIcon name="lock-keyhole" size={12} /> : null}
        <small>{computed(() => assets.count(scope) ?? "…")}</small>
      </button>
    </div>
  );
}
