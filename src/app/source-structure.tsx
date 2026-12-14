import { computed, getScope, signal } from "@takazudo/zfb/zudo-react";
import { EditIcon, EntryIcon } from "../components/icons";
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
import { hostDocumentPreviewConfigured } from "../features/delivery/host-preview-policy";
import "../features/content/styles.css";
import { metadataDraft } from "./metadata-draft";
import { MetadataPreview, pageMetadata, PageSections, readMetadataHead } from "./page-metadata";
import { domainProviderConfig } from "virtual:composer-domain-providers";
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
        const roots = structureNodes(result.project, path, target);
        mapName.value = path === "/sitemapper" && roots.length === 1 ? roots[0]!.title : "";
        const visible = path === "/sitemapper" && roots.length === 1 ? [...(roots[0]!.children ?? [])] : roots;
        if (path === "/sitemapper" && !selected.value) selected.value = roots[0]?.children?.[0]?.id;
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
    if (!site || path !== "/sitemapper") return null;
    for (const provider of site.providers.sitemaps) for (const map of provider.records) {
      if (target && (target.route !== "sitemapper" || target.providerId !== provider.id || target.sitemapId !== map.id)) continue;
      const stack = [...map.document.root];
      while (stack.length) {
        const original = stack.shift()!;
        const row = pageRows(site, key(provider.id, map.id), original, target?.route === "sitemapper" ? target.pageId : undefined).find(item => item.id === selected.value);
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
          return { page: ref, node: original, title: page.title, groups, ...content,
            metadata, draft, isDraft: signal(false),
            showMetadata: signal(false), inspectPage: signal(false), head: signal<ReturnType<typeof readMetadataHead> | null>(null),
            tags: signal("Waiting for the saved host preview.") };
        }
        stack.unshift(...original.children);
      }
    }
    return null;
  });
  const composition = computed(() => {
    const site = project.value;
    const roots = nodes.value;
    if (path !== "/composer" || !site || !roots || roots === "error") return null;
    const id = selected.value;
    const root = id ? roots.find(row => collectNodeIds([row]).includes(id)) : roots[0];
    if (!root) return null;
    for (const provider of site.providers.compositions) for (const record of provider.records) {
      if (key(provider.id, record.id) === root.id) return { title: root.title, pages: compositionPages(site, provider.id, record.id) };
    }
    return null;
  });
  const chosenPage = signal("");
  const chosen = computed(() => {
    const rows = composition.value?.pages ?? [];
    return rows.find(row => row.href === chosenPage.value) ?? rows.find(row => row.preview) ?? rows[0];
  });
  const navigation = () => <Pane class="cms-source-navigation">
      <PaneHeader as="h1" title={titles[path]} actions={<span class="cms-source-map-name">{mapName}</span>} />
      <PaneBody padded>
        <p class="cms-source-structure__note">Read only. Change structure in the project source.</p>
        <Rebuild value={nodes}>{items => {
          if (items === null) return <p role="status">Loading structure…</p>;
          if (items === "error") return <p role="alert">The saved structure is unavailable. Reopen the workspace to retry.</p>;
          if (!items.length) return target ? <p role="alert">This target is unavailable in the source view.</p> : <p>No records yet.</p>;

          return <OutlineTree label={titles[path]} nodes={items} selectedId={computed(() => selected.value)}
            onSelect={id => { if (dirty) { warning.value = "Save or cancel your metadata draft first."; drawer.value = false; return; } warning.value = ""; selected.value = id; drawer.value = false; }} expandedIds={expanded} onExpandedChange={ids => { expanded.value = ids; }}
            canInsert={() => false} canRename={() => false} showToolbar={false} />;
        }}</Rebuild>
      </PaneBody>
    </Pane>;
  return <main class="cms-source-structure" data-compositions={String(path === "/composer")} data-preview={computed(() => String(mobilePreview.value))} data-sitemap={String(path === "/sitemapper")} aria-label="Source structure">
    {navigation()}
    {path === "/composer" && <Rebuild value={composition}>{item => {
      if (!item) return null;
      return <>
        <Pane class="cms-composition-pages"><PaneHeader title="Pages using this composition" /><PaneBody padded>
          <h2>{item.title}</h2>
          {!item.pages.length && <p>No attached pages.</p>}
          {item.pages.map(row => <div class="cms-composition-use">
            <Button aria-pressed={computed(() => chosen.value === row)} on:click={() => { chosenPage.value = row.href; }}>{row.title}</Button>
            <a href={row.href}>Sitemap</a>
          </div>)}
        </PaneBody></Pane>
      </>;
    }}</Rebuild>}
    {path === "/composer" && <Pane class="cms-composition-preview"><PaneHeader title="Page preview" /><PaneBody padded>
          <Rebuild value={chosen}>{row => row?.preview && hostDocumentPreviewConfigured
            ? <SavedHostContentPreview page={row.ref} providerId={row.preview.providerId} entry={row.preview.entry}
              saveStatus="saved" integration={graph} />
            : <p class="cms-source-structure__note">No saved host preview is available for this selection.</p>}</Rebuild>
        </PaneBody></Pane>}
    {path === "/sitemapper" && <Dialog open={drawer} title="Page navigation" onClose={() => { drawer.value = false; }}>
      {navigation()}
    </Dialog>}
    {path === "/sitemapper" && <div class="cms-source-structure__page">
      <header class="cms-page-toolbar">
        <span class="cms-open-sitemap"><Button size="sm" on:click={() => { drawer.value = true; }}>Pages</Button></span>
        <h2>{computed(() => group.value?.title ?? "Content")}</h2>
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
          <PageSections draft={item.draft} node={item.node} inputs={item.metadata} tags={item.tags} onMetadata={show => { item.showMetadata.value = show; item.inspectPage.value = false; }}>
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
