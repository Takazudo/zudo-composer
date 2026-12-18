import { computed, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { MetadataDraft } from "./metadata-draft";
import { Button, Input, Textarea, PaneTabs } from "../components/ui";
import { Rebuild } from "../components/rebuild";
import { LockIcon } from "../components/icons";
import { OutlineTree, type OutlineNode } from "../components/outline-tree";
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
  /** Exact HTTPS URL of a site-owned raster served at the same public path. */
  publicSocialImage?: string;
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
    const field = model.document.fields.find(row => row.id === fieldId)!;
    const editable = input !== "ogImage" && (field.kind === "text" || field.kind === "long-text") &&
      (value === undefined || typeof value === "string");
    inputs.push({ publicSocialImage: rule.publicSocialImage, scope: [rule.templateId, rule.sitemapProviderId, rule.sitemapId, rule.pageId], input, fieldId, editable, required: field.required, label: names[input], display, suffix: input === "title" ? rule.suffix : undefined,
      href: formatIntent({ route: "content", providerId, modelId: entry.modelId, entryId: entry.id, fieldId }) });
  }
  return inputs;
}

/** The read-only notice over source-owned structure, with the page's own identity. */
export function SourceBanner({ node }: { node: SitemapNode }) {
  const source = node.source;
  return <div class="cms-source-banner" role="note">
    <LockIcon size="sm" />
    <span><strong>Managed in source code</strong>
      <small>Layout and component rules are read-only. Page ID {node.id} · {source.kind}{source.kind === "unassigned" ? "" : " " + source.ref.recordId}{node.children.length ? " · " + node.children.length + " child pages" : ""}</small></span>
  </div>;
}

export function PageSections({ draft, node, structure = [], inputs, tags, children, onMetadata }: {
  draft?: MetadataDraft; node?: SitemapNode; structure?: readonly OutlineNode[]; onMetadata?: (show: boolean) => void; inputs: ReturnType<typeof pageMetadata>; tags: ReadonlySignal<string>; children: Child;
}) {
  const active = signal<"content" | "metadata" | "structure">("content");
  if (!inputs && !node) return children;
  return <>
    <PaneTabs label="Page sections" tabs={[{ id: "content", label: "Content" }, ...(inputs ? [{ id: "metadata" as const, label: "Metadata" }] : []), ...(node ? [{ id: "structure" as const, label: "Structure" }] : [])]}
      activeId={active} onSelect={id => { if (draft?.dirty.value && id !== "metadata") { draft.message.value = "Save or cancel your metadata draft first."; return; } active.value = id; onMetadata?.(id === "metadata"); }} />
    <div hidden={computed(() => active.value !== "content")}>{children}</div>
    <Rebuild value={active}>{tab => tab === "structure" && node ? <section aria-label="Page structure" class="cms-page-structure">
      <SourceBanner node={node} />
      {structure.length ? <OutlineTree label="Page structure" nodes={structure}
        canInsert={() => false} canRename={() => false} showToolbar={false} />
        : <p class="cms-source-structure__note">This page has no composition to show.</p>}
    </section> : tab === "metadata" && inputs ? <section aria-label="Page metadata">
      <h3>Page metadata</h3>
      {inputs.map(input => {
        const props = {
          "aria-label": input.label, disabled: draft?.busy,
          modelValue: draft?.controls.get(input.fieldId),
          "on:input": (event: Event) => draft?.change(input, (event.currentTarget as HTMLInputElement).value),
        };
        return <div class="cms-meta-field">
          <a aria-label={input.label} href={input.href}><strong>{input.label}</strong><span>Open in Content</span></a>
          {draft && input.editable ? input.input === "description" || input.input === "ogDescription"
            ? <Textarea {...props} rows={3} /> : <Input type="text" {...props} /> : <span>{input.display || "No override"}</span>}
          {input.suffix ? <small>Locked suffix <code>{input.suffix}</code></small> : null}
        </div>;
      })}
      {draft && <>
        <p role="alert">{computed(() => draft.message.value || (draft.invalid.value ? "Complete required fields and leave the locked suffix out of the title." : ""))}</p>
        <div class="cms-meta-actions">
          <span hidden={computed(() => !draft.invalid.value || !draft.dirty.value)}>
            <Button disabled={draft.busy} on:click={draft.keep}>Keep partial draft in this tab</Button>
          </span>
          <span hidden={computed(() => !draft.retained.value)}>
            <Button disabled={draft.busy} on:click={draft.discard}>Discard partial draft</Button>
          </span>
          <Button disabled={draft.busy} on:click={() => { draft.request.value = { draft: false }; }}>Original</Button>
          <Button disabled={computed(() => draft.busy.value || !draft.dirty.value || draft.invalid.value)}
            on:click={() => { draft.request.value = { draft: true }; }}>Draft</Button>
          <Button disabled={computed(() => !draft.dirty.value || draft.busy.value)} on:click={draft.cancel}>Cancel</Button>
          <Button disabled={computed(() => !draft.dirty.value || draft.busy.value || draft.invalid.value)}
            on:click={() => void draft.save()}>Save draft</Button>
        </div>
      </>}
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

/** Never load a visitor origin in the editor. Use immutable uploads or the exact declared public raster path. */
export function socialImagePath(value: string, declared?: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || value !== url.href) return null;
    if (declared === value && !url.pathname.startsWith("/uploaded-assets/") &&
      /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:png|jpe?g|gif|webp)$/.test(url.pathname)) return url.pathname;
    if (
      /^\/uploaded-assets\/sha256-[a-f0-9]{64}\.(?:png|jpg|gif|webp)$/.test(url.pathname)) return url.pathname;
  } catch { /* Keep an unrecognized reference visible as text. */ }
  return null;
}

function SocialImage({ value, declared }: { value: string; declared: string | undefined }) {
  const path = socialImagePath(value, declared);
  const failed = signal(false);
  if (!path) return <code>{value}</code>;
  return <>
    <img hidden={failed} src={path} alt="Social share preview" on:error={() => { failed.value = true; }} />
    <p hidden={computed(() => !failed.value)} role="status">Social image unavailable.</p>
  </>;
}

export function MetadataPreview({ snapshot, isDraft, status, declared }: { declared: string | undefined; status: ReadonlySignal<string>; isDraft: ReadonlySignal<boolean>; snapshot: ReadonlySignal<ReturnType<typeof readMetadataHead> | null> }) {
  return <Rebuild value={snapshot}>{data => data ? <section class="cms-meta-preview" aria-label={computed(() => isDraft.value ? "Draft metadata preview" : "Saved metadata preview")}>
    <p role="status">{computed(() => isDraft.value ? "Unsaved draft" : "Original")}</p>
    <h3>Search result</h3>
    <article><strong>{data.title}</strong><p>{data.description}</p></article>
    <h3>Social share</h3>
    <article>{data.image ? <SocialImage declared={declared} value={data.image} /> : null}
      <strong>{data.socialTitle}</strong><p>{data.socialDescription}</p></article>
  </section> : <p role="status">{status}</p>}</Rebuild>;
}
