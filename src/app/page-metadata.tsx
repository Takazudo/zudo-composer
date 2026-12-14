import { computed, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { PaneTabs } from "../components/ui";
import { Rebuild } from "../components/rebuild";
import type { SiteProject } from "../site-project/model/types";
import type { ContentEntryRecord } from "../content/model";
import type { SitemapNode } from "../sitemapper/model/types";
import { formatIntent } from "./route-intents";

const names = { title: "Title", description: "Description", keywords: "Keywords",
  ogTitle: "Open Graph title", ogDescription: "Open Graph description", ogImage: "Open Graph image" };
export interface MetadataBinding {
  sitemapProviderId: string;
  sitemapId: string;
  pageId: string;
  templateId: string;
  providerId: string;
  modelId: string;
  recordId: string;
  suffix?: string;
  title: string;
  description?: string;
  keywords?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
}

export function pageMetadata(project: SiteProject, page: Pick<MetadataBinding, "sitemapProviderId" | "sitemapId" | "pageId">,
  preview: { providerId: string; entry: ContentEntryRecord } | undefined, declarations: readonly MetadataBinding[] = []) {
  if (!preview) return null;
  const { providerId, entry } = preview;
  const matches = declarations.filter(row => row.sitemapProviderId === page.sitemapProviderId &&
    row.sitemapId === page.sitemapId && row.pageId === page.pageId);
  const rule = matches[0];
  if (!rule || matches.length !== 1 || !rule.templateId || !rule.title || rule.providerId !== providerId ||
    rule.modelId !== entry.modelId || rule.recordId !== entry.id) return null;
  const model = project.providers.content.find(provider => provider.id === providerId)?.models.find(row => row.id === entry.modelId);
  if (!model) return null;
  const seen = new Set<string>();
  const inputs = [];
  for (const input of Object.keys(names) as (keyof typeof names)[]) {
    const fieldId = rule[input];
    if (fieldId === undefined) continue;
    if (seen.has(fieldId) || !model.document.fields.some(field => field.id === fieldId)) return null;
    seen.add(fieldId);
    const value = Object.hasOwn(entry.values, fieldId) ? entry.values[fieldId] : undefined;
    const display = typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : value ? "Selected image" : "";
    inputs.push({ label: names[input], display, suffix: input === "title" ? rule.suffix : undefined,
      href: formatIntent({ route: "content", providerId, modelId: entry.modelId, entryId: entry.id, fieldId }) });
  }
  return inputs;
}

export function PageSections({ node, inputs, tags, children, onMetadata }: {
  node?: SitemapNode; onMetadata?: (show: boolean) => void; inputs: ReturnType<typeof pageMetadata>; tags: ReadonlySignal<string>; children: Child;
}) {
  const active = signal<"content" | "metadata" | "structure">("content");
  if (!inputs && !node) return children;
  return <>
    <PaneTabs label="Page sections" tabs={[{ id: "content", label: "Content" }, ...(inputs ? [{ id: "metadata" as const, label: "Metadata" }] : []), ...(node ? [{ id: "structure" as const, label: "Structure" }] : [])]}
      activeId={active} onSelect={id => { active.value = id; onMetadata?.(id === "metadata"); }} />
    <div hidden={computed(() => active.value !== "content")}>{children}</div>
    <Rebuild value={active}>{tab => tab === "structure" && node ? <section aria-label="Page structure">
      <p class="cms-source-structure__note">Read only. Change structure in the project source.</p>
      <dl>
        <dt>Page ID</dt><dd>{node.id}</dd>
        <dt>Source</dt><dd>{node.source.kind}</dd>
        {node.source.kind !== "unassigned" && <>
          <dt>Provider</dt><dd>{node.source.ref.providerId}</dd>
          <dt>Record</dt><dd>{node.source.ref.recordId}</dd>
        </>}
        {node.source.kind === "mapping" && <><dt>Route</dt><dd>{node.source.route.kind}</dd></>}
        <dt>Child pages</dt><dd>{node.children.length}</dd>
      </dl>
    </section> : tab === "metadata" && inputs ? <section aria-label="Page metadata">
      <h3>Page metadata</h3>
      <p class="cms-source-structure__note">Select a field to edit it in Content.</p>
      {inputs.map(input => <div class="cms-meta-field">
        <a aria-label={input.label} href={input.href}>
          <strong>{input.label}</strong><span>Edit</span>
          <span>{input.display || "No override"}</span>
        </a>
        {input.suffix ? <small>Locked suffix <code>{input.suffix}</code></small> : null}
      </div>)}
      <details><summary>Generated HTML</summary>
        <pre class="cms-source-structure__tags">{tags}</pre>
      </details>
    </section> : null}</Rebuild>
  </>;
}

export function readMetadataHead(head: HTMLHeadElement) {
  const meta = (key: string) => head.querySelector<HTMLMetaElement>(`meta[name="${key}"],meta[property="${key}"]`)?.content;
  const title = head.querySelector("title")?.textContent || "";
  const description = meta("description");
  return { title, description, socialTitle: meta("og:title") || title,
    socialDescription: meta("og:description") || description, image: meta("og:image") };
}

export function MetadataPreview({ snapshot }: { snapshot: ReadonlySignal<ReturnType<typeof readMetadataHead> | null> }) {
  return <Rebuild value={snapshot}>{data => data ? <section class="cms-meta-preview" aria-label="Saved metadata preview">
    <h3>Search result</h3>
    <article><strong>{data.title}</strong><p>{data.description}</p></article>
    <h3>Social share</h3>
    <article>{data.image ? <code>{data.image}</code> : null}
      <strong>{data.socialTitle}</strong><p>{data.socialDescription}</p></article>
  </section> : <p role="status">Saved metadata preview unavailable.</p>}</Rebuild>;
}
