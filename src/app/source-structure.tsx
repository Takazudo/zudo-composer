import { computed, getScope, signal } from "@takazudo/zfb/zudo-react";
import { ComposerIcon, EditIcon, EntryIcon, LockIcon, SitemapperIcon } from "../components/icons";
import { Dialog } from "../components/overlay";
import { OutlineTree, collectExpandableIds, collectNodeIds, type OutlineNode } from "../components/outline-tree";
import { Rebuild } from "../components/rebuild";
import { Button, Pane, PaneBody, PaneHeader } from "../components/ui";
import type { CompositionNode } from "../composer/model/types";
import type { SitemapNode } from "../sitemapper/model/types";
import type { SiteProject } from "../site-project/model/types";
import type { ProductionProviderIntegration } from "./provider-integration";
import { createContentEntryRecord } from "../content";
import { formatIntent, type RouteIntent } from "./route-intents";
import { attachedGroups, compositionPages, detailPages, pageContent } from "./page-content";
import { SavedHostContentPreview } from "../features/content/saved-host-preview";
import { hostComponentPresentation, hostDocumentPreviewConfigured } from "../features/delivery/host-preview-policy";
import "../features/content/styles.css";
import { metadataDraft } from "./metadata-draft";
import { MetadataPreview, pageMetadata, PageSections, readMetadataHead, SourceBanner } from "./page-metadata";
import { domainProviderConfig } from "virtual:composer-domain-providers";
import type { SitemapDocument } from "../sitemapper/model/types";
import { buildSitemapOutline } from "../features/sitemapper/ui/tree/outline-model";
import { SitemapCanvas, clampCanvasZoom } from "../features/sitemapper/ui/canvas/sitemap-canvas";
import type { PageSourceLabel } from "../features/sitemapper/ui/canvas/page-source";
import { pageSources, pageStructure } from "./page-structure";
import "../features/sitemapper/styles/canvas.css";
import "./source-structure.css";

type Path = "/composer" | "/sitemapper" | "/mapping";
export function isStructurePath(path: string): path is Path {
  return path === "/composer" || path === "/sitemapper" || path === "/mapping";
}
const titles = { "/composer": "Compositions", "/sitemapper": "Sitemap", "/mapping": "Mapping rules" };
const key = (...parts: string[]) => JSON.stringify(parts);
function pageRows(project: SiteProject, prefix: string, page: SitemapNode, templateId?: string) {
  const details = detailPages(project, page);
  const rows = details.map(({ ref, node }) => ({
    id: key(prefix, page.id, ref.providerId, ref.modelId, ref.recordId), node, ref,
  }));
  const template = { id: key(prefix, page.id), node: page, ref: undefined };
  return !rows.length || templateId === page.id ? [template, ...rows] : rows;
}

function pages(project: SiteProject, prefix: string, items: SitemapNode[], templateId?: string): OutlineNode[] {
  return items.flatMap(item => pageRows(project, prefix, item, templateId).map(({ id, node: page }) => ({
    id, title: page.title, slug: page.slug, kind: page.children.length ? "group" as const : "leaf" as const,
    hint: page.source.kind === "unassigned" ? "Unassigned" : page.source.ref.recordId,
    children: pages(project, prefix, page.children, templateId),
  })));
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
    const children = pages(project, prefix, document.root, target?.route === "sitemapper" ? target.pageId : undefined);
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

/**
 * Compositions are read through the pages that use them. With no target every
 * page is listed; a composition target lists only the pages that render it.
 */
export function compositionPageNodes(project: SiteProject, pageRoots: OutlineNode[], target: RouteIntent | null): OutlineNode[] {
  if (!target) return pageRoots;
  if (target.route !== "composer" || !("compositionId" in target) || !("providerId" in target)) return [];
  const wanted = new Set(compositionPages(project, target.providerId, target.compositionId)
    .map(row => key(key(row.ref.sitemapProviderId, row.ref.sitemapId), row.ref.pageId)));
  const found: OutlineNode[] = [];
  const visit = (items: readonly OutlineNode[]) => { for (const item of items) {
    if (wanted.has(item.id)) found.push({ ...item, kind: "leaf", children: [] });
    visit(item.children ?? []);
  } };
  visit(pageRoots);
  return found;
}

interface Creation {
  limits: Readonly<Record<string, number>> | undefined;
  navigate(href: string): Promise<boolean>;
}

export function SourceStructure({ graph, path, target, creation }: { creation?: Creation; graph: ProductionProviderIntegration; path: Path; target: RouteIntent | null }) {
  let dirty = false;
  let reload = () => {};
  let registration: ReturnType<typeof graph.sessions.register> | undefined;
  const setDirty = (value: boolean) => {
    dirty = value;
    if (dirty && !registration) {
      registration = graph.sessions.register({ feature: "Metadata", providerId: graph.contentProvider.descriptor.id }, {
        async flush() { if (dirty) throw new Error("Save or cancel your metadata draft before leaving."); },
      });
      registration.changed();
    } else if (!dirty && registration) {
      registration.detach();
      registration = undefined;
    }
  };
  const pending = signal(false);
  const warning = signal("");
  const create = async (providerId: string, modelId: string) => {
    if (!creation || pending.value || graph.contentProvider.descriptor.id !== providerId) return;
    const entry = createContentEntryRecord(modelId, {}, {});
    warning.value = "";
    pending.value = true;
    try {
      await graph.contentProvider.store.putEntry(entry);
      const href = formatIntent({ route: "content", providerId, modelId, entryId: entry.id });
      if (!await creation.navigate(href)) warning.value = "Draft saved. Open " + entry.id + " in Content.";
    } catch {
      warning.value = "Check Content for " + entry.id + " before trying again.";
    } finally { pending.value = false; }
  };
  const nodes = signal<OutlineNode[] | "error" | null>(null);
  const scope = getScope();
  const project = signal<SiteProject | null>(null);
  const mapName = signal("");
  interface SitemapView { prefix: string; document: SitemapDocument; routes: ReadonlyMap<string, string>; sources: ReadonlyMap<string, PageSourceLabel> }
  const sitemap = signal<SitemapView | null>(null);
  const pageCount = signal(0);
  const view = signal<"page" | "map">("page");
  const zoom = signal(1);
  const drawer = signal(false);
  const mobilePreview = signal(false);
  const expanded = signal<string[]>([]);
  const selected = signal<string | undefined>(target?.route === "sitemapper" && target.pageId
    ? key(key(target.providerId, target.sitemapId), target.pageId) : undefined);
  scope.onActivate(() => {
    const narrow = window.matchMedia?.("(max-width: 1049px)");
    const closeDrawer = () => { drawer.value = false; };
    narrow?.addEventListener("change", closeDrawer);
    let epoch = 0;
    const refresh = async () => {
      const current = ++epoch;
      project.value = null;
      nodes.value = null;
      try {
        const result = await graph.getCurrentSiteProject({ flushSessions: false });
        if (epoch === current && result.status === "ready") project.value = result.project;
        if (epoch !== current) return;
        if (result.status !== "ready") { nodes.value = "error"; return; }
        const pageRoots = path === "/composer" ? structureNodes(result.project, "/sitemapper", null) : [];
        const roots = path === "/composer" && pageRoots.length === 1
          ? [{ ...pageRoots[0]!, children: compositionPageNodes(result.project, [...pageRoots[0]!.children ?? []], target) }]
          : path === "/composer" ? [] : structureNodes(result.project, path, target);
        mapName.value = path === "/sitemapper" && roots.length === 1 ? roots[0]!.title : "";
        sitemap.value = null;
        if (path === "/sitemapper" && roots.length === 1) for (const provider of result.project.providers.sitemaps) for (const map of provider.records) {
          if (key(provider.id, map.id) !== roots[0]!.id) continue;
          let count = 0;
          const tally = (items: readonly SitemapDocument["root"][number][]) => { for (const item of items) { count++; tally(item.children); } };
          tally(map.document.root);
          pageCount.value = count;
          sitemap.value = { prefix: roots[0]!.id, document: map.document, routes: buildSitemapOutline(map.document).routes,
            sources: pageSources(result.project, map.document) };
        }
        const visible = path !== "/mapping" && roots.length === 1 ? [...(roots[0]!.children ?? [])] : roots;
        if (path === "/composer") pageCount.value = collectNodeIds(visible).length;
        if (path !== "/mapping" && !selected.value) selected.value = visible[0]?.id;
        expanded.value = collectExpandableIds(visible);
        nodes.value = visible;
      } catch { if (epoch === current) nodes.value = "error"; }
    };
    reload = () => { void refresh(); };
    const unsubscribe = graph.subscribeChanges(channel => { if (channel !== "sessions" && !dirty) void refresh(); });
    void refresh();
    return () => { epoch++; unsubscribe(); setDirty(false); narrow?.removeEventListener("change", closeDrawer); };
  });
  const group = computed(() => {
    const site = project.value;
    if (!site || path === "/mapping") return null;
    const pageTarget = target?.route === "sitemapper" ? target : null;
    for (const provider of site.providers.sitemaps) for (const map of provider.records) {
      if (pageTarget && (pageTarget.providerId !== provider.id || pageTarget.sitemapId !== map.id)) continue;
      const stack = [...map.document.root];
      while (stack.length) {
        const original = stack.shift()!;
        const row = pageRows(site, key(provider.id, map.id), original, pageTarget?.pageId).find(item => item.id === selected.value);
        if (row) {
          const page = row.node;
          const ref = { sitemapProviderId: provider.id, sitemapId: map.id, pageId: page.id };
          const groups = attachedGroups(site, page);
          const owners = domainProviderConfig?.pageMetadata?.filter(row => row.sitemapProviderId === provider.id &&
            row.sitemapId === map.id && row.pageId === page.id);
          const content = pageContent(site, page, owners?.length === 1 ? owners[0] : undefined, groups);
          const owner = row.ref;
          const declarations = owner ? owners?.filter(rule => rule.providerId === owner.providerId &&
            rule.modelId === owner.modelId && rule.recordId === owner.recordId) : owners;
          const metadata = pageMetadata(site, ref, content.preview, declarations);
          const draft = metadata && content.preview ? metadataDraft(graph, content.preview.providerId, content.preview.entry, metadata, setDirty, reload) : undefined;
          const route = buildSitemapOutline(map.document).routes.get(page.id) ?? "/";
          return { page: ref, node: original, title: page.title, route, structure: pageStructure(site, original, route, hostComponentPresentation), groups, ...content,
            metadata, draft, isDraft: signal(false),
            showMetadata: signal(false), inspectPage: signal(false), head: signal<ReturnType<typeof readMetadataHead> | null>(null),
            tags: signal("Waiting for the saved host preview.") };
        }
        stack.unshift(...original.children);
      }
    }
    return null;
  });
  const navigation = () => <Pane class="cms-source-navigation">
      {path === "/sitemapper"
        ? <PaneHeader as="h1" title="Pages" count={pageCount} actions={<Rebuild value={sitemap}>{map => map ? <Button size="sm"
            aria-pressed={computed(() => String(view.value === "map"))} title={mapName.value ? "Visual sitemap of " + mapName.value : "Visual sitemap"}
            on:click={() => { view.value = view.value === "map" ? "page" : "map"; drawer.value = false; }}>
            <SitemapperIcon size="sm" />{computed(() => view.value === "map" ? "Tree" : "Map")}</Button> : null}</Rebuild>} />
        : path === "/composer"
          ? <PaneHeader as="h1" title={titles[path]} count={pageCount} actions={<span class="cms-source-map__lock" title="Compositions are managed in source code"><LockIcon size="xs" /><span class="sr-only">Read only</span></span>} />
          : <PaneHeader as="h1" title={titles[path]} actions={<span class="cms-source-map-name">{mapName}</span>} />}
      <PaneBody padded>
        <p class="cms-source-structure__note">{path === "/sitemapper" ? <Rebuild value={mapName}>{name => name ? <><strong class="cms-source-structure__site">{name}</strong><br /></> : null}</Rebuild> : null}Read only. Change structure in the project source.</p>
        <Rebuild value={nodes}>{items => {
          if (items === null) return <p role="status">Loading structure…</p>;
          if (items === "error") return <p role="alert">The saved structure is unavailable. Reopen the workspace to retry.</p>;
          if (!items.length) return target ? <p role="alert">This target is unavailable in the source view.</p> : <p>No records yet.</p>;

          return <OutlineTree label={titles[path]} nodes={items} selectedId={computed(() => selected.value)}
            onSelect={id => { if (dirty) { warning.value = "Save or cancel your metadata draft first."; drawer.value = false; return; } warning.value = ""; selected.value = id; drawer.value = false; view.value = "page"; }} expandedIds={expanded} onExpandedChange={ids => { expanded.value = ids; }}
            canInsert={() => false} canRename={() => false} showToolbar={false} />;
        }}</Rebuild>
      </PaneBody>
    </Pane>;
  const selectedPage = computed(() => {
    const map = sitemap.value;
    const id = selected.value;
    if (!map || !id) return null;
    const parts = JSON.parse(id) as string[];
    return parts.length === 2 && parts[0] === map.prefix ? parts[1]! : null;
  });
  const visualSitemap = () => <Rebuild value={sitemap}>{map => map ? <Pane class="cms-source-map" label="Visual sitemap">
    <PaneHeader title={<><SitemapperIcon size="sm" /> Visual sitemap</>} actions={<>
      <span class="cms-source-map__lock"><LockIcon size="xs" />Read only</span>
      <Button size="sm" on:click={() => { view.value = "page"; }}>Page view</Button>
    </>} />
    <PaneBody class="cms-source-map__body">
      <SitemapCanvas readOnly document={map.document} routes={map.routes} sources={map.sources}
        selectedId={selectedPage} zoom={zoom} onZoomChange={next => { zoom.value = clampCanvasZoom(next); }}
        onSelect={id => {
          if (dirty) { warning.value = "Save or cancel your metadata draft first."; return; }
          warning.value = ""; selected.value = key(map.prefix, id); view.value = "page";
        }} />
    </PaneBody>
  </Pane> : null}</Rebuild>;
  return <main class="cms-source-structure" data-view={view} data-compositions={String(path === "/composer")} data-preview={computed(() => String(mobilePreview.value))} data-sitemap={String(path === "/sitemapper")} aria-label="Source structure">
    {navigation()}
    {path === "/composer" && <Rebuild value={group}>{item => item ? <Pane class="cms-composition-page" label="Page composition">
      <PaneHeader title={<><ComposerIcon size="sm" /> Page composition</>} actions={<span class="cms-source-map__lock"><LockIcon size="xs" />Read only</span>} />
      <PaneBody padded>
        <div class="cms-composition-page__title"><h2>{item.title}</h2><code class="cms-page-toolbar__route">{item.route}</code></div>
        <SourceBanner node={item.node} />
        {item.structure.length ? <OutlineTree label="Page composition" nodes={item.structure}
          canInsert={() => false} canRename={() => false} showToolbar={false} />
          : <p class="cms-source-structure__note">This page has no composition to show.</p>}
        <p><a href={formatIntent({ route: "sitemapper", providerId: item.page.sitemapProviderId, sitemapId: item.page.sitemapId, pageId: item.page.pageId })}>Edit this page's content in Sitemap</a></p>
      </PaneBody>
    </Pane> : <Pane class="cms-composition-empty"><PaneBody padded>
      <p class="cms-source-structure__note">Select a page to see its composition.</p>
    </PaneBody></Pane>}</Rebuild>}
    {path === "/composer" && <Rebuild value={group}>{item => item ? <Pane class="cms-composition-preview"><PaneHeader title="Live preview" /><PaneBody padded>
      {item.preview && hostDocumentPreviewConfigured
        ? <SavedHostContentPreview page={item.page} providerId={item.preview.providerId} entry={item.preview.entry}
          saveStatus="saved" integration={graph} />
        : <p class="cms-source-structure__note">No saved host preview is available for this selection.</p>}
    </PaneBody></Pane> : null}</Rebuild>}
    {path === "/sitemapper" && <Dialog open={drawer} title="Page navigation" onClose={() => { drawer.value = false; }}>
      {navigation()}
    </Dialog>}
    {path === "/sitemapper" && <div class="cms-source-structure__map" hidden={computed(() => view.value !== "map")}>
      <header class="cms-page-toolbar">
        <span class="cms-open-sitemap"><Button size="sm" on:click={() => { drawer.value = true; }}>Pages</Button></span>
        <h2>{computed(() => group.value?.title ?? "Sitemap")}</h2>
        <Rebuild value={group}>{item => item ? <code class="cms-page-toolbar__route">{item.route}</code> : null}</Rebuild>
      </header>
      {visualSitemap()}
    </div>}
    {path === "/sitemapper" && <div class="cms-source-structure__page" hidden={computed(() => view.value === "map")}>
      <header class="cms-page-toolbar">
        <span class="cms-open-sitemap"><Button size="sm" on:click={() => { drawer.value = true; }}>Pages</Button></span>
        <h2>{computed(() => group.value?.title ?? "Content")}</h2>
        <Rebuild value={group}>{item => item ? <code class="cms-page-toolbar__route">{item.route}</code> : null}</Rebuild>
        <Rebuild value={group}>{item => item?.preview && hostDocumentPreviewConfigured ?
          <span class="cms-page-toolbar__inspect" hidden={computed(() => !item.showMetadata.value)}>
            <Button size="sm" on:click={() => { item.inspectPage.value = !item.inspectPage.value; }}>
              {computed(() => item.inspectPage.value ? "Show metadata" : "Open preview")}
            </Button>
          </span> : null}</Rebuild>
        <span class="cms-open-preview"><Button size="sm" on:click={() => { mobilePreview.value = !mobilePreview.value; }}>
          {computed(() => mobilePreview.value ? "Back to content" : "Preview")}
        </Button></span>
      </header>
      <Pane class="cms-source-structure__content"><PaneBody padded>
        <Rebuild value={group}>{item => item ? <section aria-label="Page content">
          <PageSections draft={item.draft} node={item.node} structure={item.structure} inputs={item.metadata} tags={item.tags} onMetadata={show => { item.showMetadata.value = show; item.inspectPage.value = false; }}>
          {"href" in item && item.href ? <a href={item.href}>{item.label}</a> : null}
          {item.groups.length && !("href" in item) ? null : <p>{item.note}</p>}
          {item.groups.map(list => {
            const model = list.collection;
            const limits = creation?.limits;
            const limit = model && limits && Object.hasOwn(limits, model.modelId) ? limits[model.modelId] : undefined;
            const allowed = model && model.providerId === "content-filesystem" && limit !== undefined &&
              Number.isSafeInteger(limit) && model.count < limit;
            return <AttachedList list={list} action={allowed ? <Button disabled={pending}
              on:click={() => { void create(model.providerId, model.modelId); }}>Add entry</Button> : null} />;
          })}
          </PageSections>
        </section> : null}</Rebuild>
        <Rebuild value={warning}>{message => message ? <p role="alert">{message}</p> : null}</Rebuild>
      </PaneBody></Pane>
      <PreviewDivider />
      <Pane class="cms-source-structure__preview"><PaneHeader title="Preview" /><PaneBody padded>
        <Rebuild value={group}>{item => item?.preview && hostDocumentPreviewConfigured
          ? <>
            <div hidden={computed(() => !item.showMetadata.value)}>
              <span class="cms-open-preview"><Button size="sm" on:click={() => { item.inspectPage.value = !item.inspectPage.value; }}>
                {computed(() => item.inspectPage.value ? "Show metadata" : "Open preview")}
              </Button></span>
              <div hidden={item.inspectPage}><MetadataPreview declared={item.metadata?.[0]?.publicSocialImage} status={item.tags} isDraft={item.isDraft} snapshot={item.head} /></div>
            </div>
            <div hidden={computed(() => item.showMetadata.value && !item.inspectPage.value)}><SavedHostContentPreview page={item.page} providerId={item.preview.providerId} entry={item.draft?.entry ?? item.preview.entry} comparison={item.draft?.request}
            saveStatus="saved" integration={graph} onHead={(tags, head, draft, status) => {
              item.isDraft.value = !!draft;
              item.tags.value = tags || status || "No rendered tags available.";
              item.head.value = head && tags ? readMetadataHead(head) : null;
            }} /></div></>
          : <p class="cms-source-structure__note">{item?.preview ? "This project has no saved host renderer." : "Select a page with a bound entry to preview its saved content."}</p>}
        </Rebuild>
      </PaneBody></Pane>
    </div>}
  </main>;
}

function AttachedList({ list, action }: { action: import("@takazudo/zfb/zudo-react").Child; list: ReturnType<typeof attachedGroups>[number] }) {
  const offset = signal(0);
  const size = 20;
  const end = computed(() => Math.min(offset.value + size, list.entries.length));
  return <section class="cms-source-structure__group" aria-label={list.label}>
    <div class="cms-group-heading">
      <h3>{list.href ? <a href={list.href}>{list.label}</a> : list.label}</h3>
      {list.collection ? <span>{list.entries.length}</span> : null}
      {action}
    </div>
    {!list.entries.length ? <p class="cms-source-structure__note">{list.note}</p> : null}
    <Rebuild value={offset}>{start => list.entries.length ? <ol start={start + 1}>
      {list.entries.slice(start, start + size).map(entry => <li>
        <a class="cms-entry-link" href={entry.href} title={entry.label} aria-label={entry.label + (entry.pinned ? " · Pinned" : "")}>
          <EntryIcon size="sm" />
          <span class="cms-entry-copy">
            <strong>{entry.heading}</strong>
            {entry.description ? <small>{entry.description}</small> : null}
          </span>
          {entry.pinned ? <span class="cms-entry-pin">Pinned</span> : null}
          <EditIcon size="sm" />
        </a>
      </li>)}
    </ol> : null}</Rebuild>
    <details>
      <summary>Placement and query</summary>
      <p>{list.placement}</p>
      {list.entries.length ? <p>{list.note}</p> : null}
    </details>
    {list.entries.length > size ? <div>
      <Button disabled={computed(() => offset.value === 0)} on:click={() => { offset.value -= size; }}>Previous</Button>
      <span role="status">{computed(() => (offset.value + 1) + "–" + end.value + " of " + list.entries.length)}</span>
      <Button disabled={computed(() => end.value === list.entries.length)} on:click={() => { offset.value += size; }}>Next</Button>
    </div> : null}
  </section>;
}

function PreviewDivider() {
  const ref = { current: null as HTMLDivElement | null };
  getScope().onActivate(() => {
    const handle = ref.current;
    const parent = handle?.parentElement;
    if (!handle || !parent) return;
    const width = () => handle.previousElementSibling!.getBoundingClientRect().width;
    function bounds() {
      const wide = window.innerWidth >= 1750;
      const min = wide ? 370 : 346;
      return { min, max: Math.max(min, parent!.clientWidth - (wide ? 400 : 345)) };
    }
    const sync = () => {
      const { min, max } = bounds();
      handle.setAttribute("aria-valuemin", String(min));
      handle.setAttribute("aria-valuemax", String(max));
      handle.setAttribute("aria-valuenow", String(Math.round(width())));
    };
    const set = (value: number) => {
      const { min, max } = bounds();
      parent.style.setProperty("--source-content-width", Math.min(max, Math.max(min, value)) + "px");
      sync();
    };
    const reset = () => { parent.style.removeProperty("--source-content-width"); sync(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") set(width() + 16);
      else if (event.key === "ArrowLeft") set(width() - 16);
      else if (event.key === "Home") set(bounds().min);
      else if (event.key === "End") set(bounds().max);
      else if (event.key === "Enter") reset();
      else return;
      event.preventDefault();
    };
    let origin = 0;
    const start = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      origin = width() - event.clientX;
      handle.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (handle.hasPointerCapture(event.pointerId)) set(origin + event.clientX);
    };
    handle.addEventListener("keydown", key);
    handle.addEventListener("pointerdown", start);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("dblclick", reset);
    window.addEventListener("resize", sync);
    sync();
    return () => {
      handle.removeEventListener("keydown", key);
      handle.removeEventListener("pointerdown", start);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("dblclick", reset);
      window.removeEventListener("resize", sync);
    };
  });
  return <div ref={ref} role="separator" aria-label="Resize page content" aria-orientation="vertical"
    tabindex={0} class="cms-source-divider" />;
}
