import { computed, getScope, signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { ProductionProviderIntegration } from "../../app/provider-integration";
import { Rebuild } from "../../components/rebuild";
import { Button, PaneSection } from "../../components/ui";
import type { ContentEntryRef } from "../../content/model";
import { compileWithCapturedAsset } from "../../site-project/assets/compile";
import type { SiteCompiledRoute } from "../../site-project/compiler";
import type { SiteProject, SiteProjectRecordRef } from "../../site-project/model/types";
import { toDeliveryHref } from "../delivery/routing";

interface PageUsage { title: string; pathname: string; fields: Set<string> }

export function boundPages(project: SiteProject, routes: readonly SiteCompiledRoute[], owner: ContentEntryRef): PageUsage[] {
  const matches = (entry: ContentEntryRef | undefined) => entry?.providerId === owner.providerId
    && entry.modelId === owner.modelId && entry.recordId === owner.recordId;
  const attachments = new Map(project.collectionAttachments.map(item => [item.id, item.mapping]));
  const mappings = new Map(project.providers.mappings.map(provider => [String(provider.id), new Map(provider.records.map(record => [record.id, record.document]))]));
  return routes.flatMap(route => {
    const fields = new Set<string>();
    let used = false;
    function include(ref: SiteProjectRecordRef | undefined, nodeId?: string) {
      if (!ref) return;
      const mapping = mappings.get(ref.providerId)?.get(ref.recordId);
      if (!mapping || mapping.contentModel.providerId !== owner.providerId || mapping.contentModel.recordId !== owner.modelId) return;
      for (const binding of mapping.bindings) {
        if (nodeId && binding.target.nodeId !== nodeId) continue;
        used = true;
        if (binding.sourceFieldId) fields.add(binding.sourceFieldId);
      }
    }
    if (route.source.kind === "mapping" && matches(route.selectedEntry)) include(route.source.ref);
    for (const source of route.materializationSources ?? []) {
      // Ancestors select the occurrence. The innermost entry owns this attachment's bindings.
      if (matches(source.entries.at(-1))) include(attachments.get(source.attachmentId), source.nodeId);
    }
    return used ? [{ title: route.displayTitle, pathname: route.pathname, fields }] : [];
  });
}

export function SavedPageBindings({ integration, owner, fieldId }: {
  integration: ProductionProviderIntegration; owner: ContentEntryRef; fieldId: ReadonlySignal<string>;
}) {
  const scope = getScope();
  const pages = signal<PageUsage[]>([]);
  const message = signal("");
  const busy = signal(false);
  let generation = 0;
  const load = async () => {
    const request = ++generation;
    busy.value = true;
    pages.value = [];
    message.value = "Checking saved pages…";
    try {
      const snapshot = await integration.getCurrentSiteProject({ flushSessions: false });
      if (request !== generation) return;
      if (snapshot.status !== "ready") throw snapshot.error;
      const result = await compileWithCapturedAsset(snapshot.project, { catalog: integration.componentProvider.catalog, assetStore: integration.assetProvider?.store });
      if (request !== generation) return;
      if (result.status === "blocked") throw new Error(result.diagnostics[0]?.message ?? "Compilation blocked.");
      pages.value = boundPages(snapshot.project, result.build.routes, owner);
      message.value = "";
    } catch (cause) {
      if (request === generation) message.value = "Scan incomplete. " + (cause instanceof Error ? cause.message : "Try again.");
    } finally {
      if (request === generation) busy.value = false;
    }
  };
  scope.onActivate(() => {
    const stop = integration.subscribeChanges(channel => {
      if (channel === "sessions") return;
      generation++;
      busy.value = false;
      pages.value = [];
      message.value = "Workspace changed. Refresh affected pages.";
    });
    void load();
    return () => { generation++; stop(); };
  });
  const matches = computed(() => pages.value.filter(page => !fieldId.value || page.fields.has(fieldId.value)));
  return <PaneSection title="Saved page bindings">
    <p class="sg-content-note">Compiled working pages only. Unsaved edits are excluded. Links open the latest working preview.</p>
    <p class="sg-content-note" aria-live="polite">{computed(() => message.value || (matches.value.length ? "" : "No matching saved bindings."))}</p>
    <Rebuild value={matches}>{items => <ul class="sg-content-usage">
      {items.map(page => <li><a class="sg-content-link" href={toDeliveryHref(page.pathname, "/website-preview")} target="_blank" rel="noreferrer">{page.title} · {page.pathname}</a></li>)}
    </ul>}</Rebuild>
    <Button size="sm" disabled={busy} on:click={() => void load()}>Refresh affected pages</Button>
  </PaneSection>;
}
