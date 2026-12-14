import { computed, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { PaneTabs } from "../components/ui";
import { Rebuild } from "../components/rebuild";
import type { SiteProject } from "../site-project/model/types";
import type { ContentEntryRecord } from "../content/model";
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

export function PageSections({ inputs, tags, children }: {
  inputs: ReturnType<typeof pageMetadata>; tags: ReadonlySignal<string>; children: Child;
}) {
  const active = signal<"content" | "metadata">("content");
  if (!inputs) return children;
  return <>
    <PaneTabs label="Page sections" tabs={[{ id: "content", label: "Content" }, { id: "metadata", label: "Metadata" }]}
      activeId={active} onSelect={id => { active.value = id; }} />
    <div hidden={computed(() => active.value !== "content")}>{children}</div>
    <Rebuild value={active}>{tab => tab === "metadata" ? <section aria-label="Page metadata">
      <p>Open a field in Content to edit its saved value.</p>
      <dl>{inputs.map(input => <>
        <dt><a href={input.href}>{input.label}</a></dt>
        <dd>{input.display || "No override"}{input.suffix ? <span> · Locked suffix <code>{input.suffix}</code></span> : null}</dd>
      </>)}</dl>
      <h3>Rendered tags</h3>
      <pre class="cms-source-structure__tags">{tags}</pre>
    </section> : null}</Rebuild>
  </>;
}
