import { computed, For, Show, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { memo } from "../../../components/reactive";
import { formatIntent } from "../../route-intents";
import { ListScroll } from "../entry-list";
import type { StudioState } from "../studio-state";
import type { BlockList, BlockPart, PageBlock, PageOutline } from "./page-outline";
import "./structure.css";

const EMPTY: PageOutline = { header: [], main: [], footer: [], rules: [], layout: "" };

/** The open page as its source code lays it out: shared blocks around the page's own sections. Nothing here can be changed. */
export function StructureView({ studio }: { studio: StudioState }): Child {
  const outline = memo(() => studio.site.index.value?.outline(studio.page.value?.pathname ?? "") ?? EMPTY, Object.is);
  const problem = computed(() => studio.page.value?.problem);
  const blocks = (area: "header" | "main" | "footer") => <Blocks studio={studio} blocks={computed(() => outline.value[area])} />;
  return (
    <ListScroll studio={studio} of="structure:" class="cms-structure">
      <div class="cms-source-note"><LineIcon name="file-code-2" size={19} /><span><b>Managed in source code</b><span>Layout and component rules are read-only.</span></span></div>
      <Show when={computed(() => problem.value !== undefined)}>{() => <p class="cms-page-problem" role="status" title={computed(() => studio.page.value?.problemDetail ?? null)}><LineIcon name="circle-alert" size={15} /><span>{computed(() => problem.value ?? "")}</span></p>}</Show>
      <div class="cms-struct-root">
        <LineIcon name="layout-template" size={18} /><b>Page</b><code>{computed(() => studio.page.value?.address ?? "")}</code>
        <span class="cms-struct-root__names">{computed(() => outline.value.layout)}</span>
      </div>
      <Show when={computed(() => problem.value === undefined)}>{() => (
        <div class="cms-struct-tree">
          {blocks("header")}
          <div class="cms-struct-label"><LineIcon name="rows-3" size={16} /><b>Main</b></div>
          <div class="cms-struct-tree">{blocks("main")}</div>
          {blocks("footer")}
        </div>
      )}</Show>
    </ListScroll>
  );
}

function Blocks({ studio, blocks }: { studio: StudioState; blocks: ReadonlySignal<readonly PageBlock[]> }): Child {
  return <For each={blocks} by={(block) => `${studio.page.value?.pathname} ${block.key} ${block.decoration}`}>{(block) => <Block studio={studio} block={block} />}</For>;
}

function Block({ studio, block }: { studio: StudioState; block: ReadonlySignal<PageBlock> }): Child {
  const fields = computed(() => block.value.fields.join(" · "));
  const { nodeId } = block.value;
  const info = () => (
    <span class="cms-node-info">
      <LineIcon name={computed(() => block.value.icon)} size={17} />
      <span><b>{computed(() => block.value.title)}</b><span>{computed(() => block.value.note)}</span></span>
    </span>
  );
  if (block.value.decoration) return <div class="cms-struct-node cms-struct-node--static">{info()}</div>;
  return (
    <details class="cms-struct-node">
      <summary>
        {info()}
        <LineIcon name="chevron-down" size={16} />
      </summary>
      <div class="cms-struct-details">
        <code>{computed(() => block.value.component)}</code>
        <Show when={computed(() => fields.value !== "")}>{() => <div>{fields}</div>}</Show>
        <For each={computed(() => block.value.lists)} by={(list) => `${list.mapping.providerId}/${list.mapping.recordId}`}>{(list) => <Rule list={list} />}</For>
        <Show when={computed(() => block.value.parts.length > 0)}>{() => (
          <ul class="cms-struct-parts" aria-label="Components">
            <For each={computed(() => block.value.parts.map((part, at) => ({ part, at })))} by={({ part, at }) => `${at}/${part.component}`}>{(row) => <Part part={computed(() => row.value.part)} />}</For>
          </ul>
        )}</Show>
        <button type="button" class="cms-text-link" on:click={() => studio.pointOut(nodeId)}><LineIcon name="scan-eye" size={15} />Locate in preview</button>
      </div>
    </details>
  );
}

/** What fills a list, with the way to the rule itself. */
function Rule({ list }: { list: ReadonlySignal<BlockList> }): Child {
  const { mapping } = list.value;
  return (
    <div class="cms-struct-rule">
      <LineIcon name="list" size={14} />
      <span>{computed(() => list.value.rule)} <a class="cms-text-link cms-act" href={formatIntent({ route: "mapping", providerId: mapping.providerId, mappingId: mapping.recordId })}>Content rule</a></span>
    </div>
  );
}

function Part({ part }: { part: ReadonlySignal<BlockPart> }): Child {
  const name = computed(() => `${part.value.title}${part.value.count > 1 ? ` × ${part.value.count}` : ""}`);
  return <li style={computed(() => `--depth: ${part.value.depth}`)}><span>{name}</span><code>{computed(() => part.value.component)}</code></li>;
}
