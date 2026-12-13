import { computed, getScope, signal } from "@takazudo/zfb/zudo-react";
import { OutlineTree, collectExpandableIds, collectNodeIds, type OutlineNode } from "../components/outline-tree";
import { Rebuild } from "../components/rebuild";
import { Pane, PaneBody, PaneHeader } from "../components/ui";
import type { CompositionNode } from "../composer/model/types";
import type { SitemapNode } from "../sitemapper/model/types";
import type { SiteProject } from "../site-project/model/types";
import type { ProductionProviderIntegration } from "./provider-integration";
import type { RouteIntent } from "./route-intents";
import "./source-structure.css";

type Path = "/composer" | "/sitemapper" | "/mapping";
export function isStructurePath(path: string): path is Path {
  return path === "/composer" || path === "/sitemapper" || path === "/mapping";
}
const titles = { "/composer": "Compositions", "/sitemapper": "Sitemap", "/mapping": "Mapping rules" };
const key = (...parts: string[]) => JSON.stringify(parts);
function pages(prefix: string, items: SitemapNode[]): OutlineNode[] {
  return items.map(page => ({
    id: key(prefix, page.id), title: page.title, slug: page.slug, kind: page.children.length ? "group" : "leaf",
    hint: page.source.kind === "unassigned" ? "Unassigned" : page.source.ref.recordId,
    children: pages(prefix, page.children),
  }));
}
function components(prefix: string, items: CompositionNode[]): OutlineNode[] {
  return items.map(node => {
    const children = Object.entries(node.slots).map(([slot, nodes]): OutlineNode => ({
      id: key(prefix, node.id, slot), title: slot, variant: "slot", kind: "group", children: components(prefix, nodes),
    }));
    return { id: key(prefix, node.id), title: node.componentId, hint: node.id, kind: children.length ? "group" : "leaf", children };
  });
}

export function structureNodes(project: SiteProject, path: Path, target: RouteIntent | null): OutlineNode[] {
  const nodes: OutlineNode[] = [];
  const matches = (provider: string, id: string) => {
    if (!target) return true;
    if (!("providerId" in target) || provider !== target.providerId) return false;
    if ("compositionId" in target) return target.compositionId === id;
    if ("mappingId" in target) return target.mappingId === id;
    return "sitemapId" in target && target.sitemapId === id;
  };
  if (path === "/sitemapper") for (const provider of project.providers.sitemaps) for (const { id, document } of provider.records) {
    if (!matches(provider.id, id)) continue;
    const prefix = key(provider.id, id);
    const children = pages(prefix, document.root);
    if (target?.route === "sitemapper" && target.pageId && !collectNodeIds(children).includes(key(prefix, target.pageId))) continue;
    nodes.push({ id: prefix, kind: "group", title: document.name, children });
  }
  if (path === "/composer") for (const provider of project.providers.compositions) for (const { id, document } of provider.records) {
    if (!matches(provider.id, id)) continue;
    const prefix = key(provider.id, id);
    nodes.push({ id: prefix, kind: "group", title: document.name, children: components(prefix, document.root) });
  }
  if (path === "/mapping") for (const provider of project.providers.mappings) for (const { id, document } of provider.records) {
    if (!matches(provider.id, id)) continue;
    nodes.push({ id: key(provider.id, id), kind: "group", title: document.name, hint: document.contentModel.recordId,
      children: document.bindings.map(binding => ({
        id: key(provider.id, id, binding.id), kind: "leaf", title: binding.sourceFieldId ?? "Entry ID",
        hint: binding.target.nodeId + "." + binding.target.prop,
      })) });
  }
  return nodes;
}

export function SourceStructure({ graph, path, target }: { graph: ProductionProviderIntegration; path: Path; target: RouteIntent | null }) {
  const nodes = signal<OutlineNode[] | "error" | null>(null);
  const scope = getScope();
  const selected = signal<string | undefined>(target?.route === "sitemapper" && target.pageId
    ? key(key(target.providerId, target.sitemapId), target.pageId) : undefined);
  scope.onActivate(() => {
    let epoch = 0;
    const refresh = async () => {
      const current = ++epoch;
      nodes.value = null;
      try {
        const result = await graph.getCurrentSiteProject({ flushSessions: false });
        if (epoch === current) nodes.value = result.status === "ready" ? structureNodes(result.project, path, target) : "error";
      } catch { if (epoch === current) nodes.value = "error"; }
    };
    const unsubscribe = graph.subscribeChanges(() => { void refresh(); });
    void refresh();
    return () => { epoch++; unsubscribe(); };
  });
  return <main class="cms-source-structure" aria-label="Source structure">
    <Pane>
      <PaneHeader as="h1" title={titles[path]} />
      <PaneBody padded>
        <p class="cms-source-structure__note">Read only. Change structure in the project source.</p>
        <Rebuild value={nodes}>{items => {
          if (items === null) return <p role="status">Loading structure…</p>;
          if (items === "error") return <p role="alert">The saved structure is unavailable. Reopen the workspace to retry.</p>;
          if (!items.length) return target ? <p role="alert">This target is unavailable in the source view.</p> : <p>No records yet.</p>;
          const expanded = signal(collectExpandableIds(items));
          return <OutlineTree label={titles[path]} nodes={items} selectedId={computed(() => selected.value)}
            onSelect={id => { selected.value = id; }} expandedIds={expanded} onExpandedChange={ids => { expanded.value = ids; }}
            canInsert={() => false} canRename={() => false} showToolbar={false} />;
        }}</Rebuild>
      </PaneBody>
    </Pane>
  </main>;
}
