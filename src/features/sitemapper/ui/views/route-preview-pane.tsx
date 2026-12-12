import { hostDocumentPreviewConfigured } from "../../../delivery/host-preview-policy";
import { formatIntent, type RouteIntent } from "../../../../app/route-intents";
import { computed, type Child } from "@takazudo/zfb/zudo-react";
import { Banner, Button, Chip, Pane, PaneBody, PaneHeader, type DataTableColumn, DataTable } from "../../../../components/ui";
import { toSignal, type MaybeSignal } from "../../../../components/reactive";
import { liveSlot, Rebuild, type LiveChild } from "../../../../components/rebuild";
import { indexDocument, type MappingRef, type SitemapDocument } from "../../../../sitemapper/model";
import type { DerivedSitemapRoute, SitemapRouteDiagnostic, SitemapRouteExpansion } from "../../../../sitemapper/routes";

export interface AuthoringRouteExpansion extends SitemapRouteExpansion {
  contentByMapping?: WeakMap<MappingRef, { providerId: string; recordId: string }>;
}

export interface RoutePreviewPaneProps {
  document: MaybeSignal<SitemapDocument>;
  authoredRoutes: MaybeSignal<ReadonlyMap<string, string>>;
  expansion: MaybeSignal<AuthoringRouteExpansion | null>;
  selectedId: MaybeSignal<string | null>;
  onSelect: (nodeId: string) => void;
  onDiagnostic?: (diagnostic: SitemapRouteDiagnostic) => void;
  activeProvider?: MaybeSignal<string | undefined>;
  flush?: () => void;
  notice?: LiveChild;
}

function destination(intent: RouteIntent): string | undefined {
  // An invalid external reference must not hide the rest of the diagnostics table.
  try { return formatIntent(intent); } catch { return undefined; }
}

export function routeIdentity(route: DerivedSitemapRoute): string {
  const entry = route.selectedEntry;
  const entryKey = entry ? `${entry.providerId}:${entry.modelId}:${entry.recordId}` : "";
  return `${route.nodeId}|${route.pathname}|${entryKey}`;
}

function routeDiagnostics(route: DerivedSitemapRoute, diagnostics: readonly SitemapRouteDiagnostic[]): SitemapRouteDiagnostic[] {
  return diagnostics.filter((diagnostic) => diagnostic.nodeId === route.nodeId
    && (diagnostic.entryId === undefined || diagnostic.entryId === route.entryId)
    && (diagnostic.path === undefined || diagnostic.path === route.pathname));
}

function sourceLabel(route: DerivedSitemapRoute): string {
  switch (route.sourceKind) {
    case "mapping": return "Mapping route family";
    case "composition": return "Composition";
    case "unassigned": return "Unassigned";
  }
}

function contextLabel(route: DerivedSitemapRoute): string {
  if (!route.ancestors.length) return "Root";
  return route.ancestors.map((ancestor) => ancestor.displayTitle).join(" › ");
}

function statusFor(route: DerivedSitemapRoute, diagnostics: readonly SitemapRouteDiagnostic[]): "ready" | "blocked" {
  return routeDiagnostics(route, diagnostics).some((diagnostic) => diagnostic.severity !== "nonblocking") ? "blocked" : "ready";
}

export function RoutePreviewPane({ document: documentProp, authoredRoutes: authoredRoutesProp, expansion: expansionProp, selectedId: selectedIdProp, onSelect, onDiagnostic, activeProvider, flush, notice }: RoutePreviewPaneProps): Child {
  const inspect = onDiagnostic ?? ((item: SitemapRouteDiagnostic) => onSelect(item.nodeId));
  const provider = toSignal(activeProvider);
  const document = toSignal(documentProp);
  const authoredRoutes = toSignal(authoredRoutesProp);
  const expansion = toSignal(expansionProp);
  const selectedId = toSignal(selectedIdProp);
  // The table is read-only; it rebuilds when its inputs change, while selection only toggles `aria-pressed`.
  let last: { document: SitemapDocument; authoredRoutes: ReadonlyMap<string, string>; expansion: AuthoringRouteExpansion | null } | null = null;
  const inputs = computed(() => {
    const next = { document: document.value, authoredRoutes: authoredRoutes.value, expansion: expansion.value };
    if (!last || last.document !== next.document || last.authoredRoutes !== next.authoredRoutes || last.expansion !== next.expansion) last = next;
    return last;
  });
  return (
    <Pane variant="canvas" label="Route preview" class="sg-sitemapper-main sg-sitemapper-route-preview">
      <Rebuild value={expansion}>{(value) => <PaneHeader title="Route preview" count={value?.derivedRouteCount} />}</Rebuild>
      <PaneBody class="sg-sitemapper-main__body">
        <div class="sg-sitemapper-main__notice">{liveSlot(notice)}</div>
        <Rebuild value={inputs}>{({ document: current, authoredRoutes: routesByNode, expansion: currentExpansion }) => {
          if (currentExpansion === null) {
            return <div class="sg-sitemapper-view-empty"><p role="status">Route expansion is unavailable until the Mapping catalog is ready.</p></div>;
          }
          const routes = currentExpansion.routes;
          const diagnostics = currentExpansion.diagnostics;
          const nodes = indexDocument(current).byId;
          const diagnosticBanner = (diagnostic: SitemapRouteDiagnostic): Child => {
            const source = nodes.get(diagnostic.nodeId)?.node.source;
            const model = source?.kind === "mapping" ? currentExpansion.contentByMapping?.get(source.ref) : undefined;
            const href = (diagnostic.code === "entry-slug-missing" || diagnostic.code === "entry-slug-invalid")
              && model && diagnostic.entryId && source?.kind === "mapping" && source.route.kind === "entry-field"
              ? destination({ route: "content", providerId: model.providerId, modelId: model.recordId, entryId: diagnostic.entryId, fieldId: source.route.fieldId })
              : undefined;
            return (
              <Banner
                tone={diagnostic.severity === "nonblocking" ? "warn" : "err"}
                action={href ? <a href={href} on:click={() => flush?.()}>Edit slug · {diagnostic.entryId}</a>
                  : diagnostic.nodeId ? <Button size="xs" variant="ghost" on:click={() => inspect(diagnostic)}>Inspect node</Button> : undefined}
              >
                {diagnostic.message}
              </Banner>
            );
          };
          const columns: readonly DataTableColumn<DerivedSitemapRoute>[] = [
            {
              key: "pattern",
              header: "Pattern",
              variant: "muted",
              cell: (route) => <code class="sg-sitemapper-route">{routesByNode.get(route.nodeId) ?? "/"}</code>,
            },
            {
              key: "concrete",
              header: "Concrete path",
              variant: "name",
              cell: (route) => <button type="button" class="sg-sitemapper-route-link" on:click={() => onSelect(route.nodeId)}>{route.pathname}</button>,
            },
            {
              key: "source",
              header: "Source",
              cell: (route) => <span class="sg-sitemapper-route-source"><strong>{sourceLabel(route)}</strong><span>{nodes.get(route.nodeId)?.node.title ?? route.nodeId}</span></span>,
            },
            {
              key: "entry",
              header: "Entry",
              variant: "muted",
              cell: (route) => {
                const ref = route.selectedEntry;
                if (!ref) return <span class="sg-sitemapper-blank">—</span>;
                const source = nodes.get(route.nodeId)?.node.source;
                const fieldId = source?.kind === "mapping" && source.route.kind === "entry-field" ? source.route.fieldId : undefined;
                const href = destination({ route: "content", providerId: ref.providerId, modelId: ref.modelId, entryId: ref.recordId, fieldId });
                const label = <code class="sg-sitemapper-route">{`${ref.providerId}:${ref.modelId}:${ref.recordId}`}</code>;
                return href ? <a href={href} on:click={() => flush?.()}>{label}</a> : label;
              },
            },
            {
              key: "context",
              header: "Context",
              variant: "muted",
              cell: (route) => contextLabel(route),
            },
            {
              key: "status",
              header: "Status",
              cell: (route) => statusFor(route, diagnostics) === "ready"
                ? <Chip tone="ok" dot>Ready</Chip>
                : <Chip tone="err" dot>Blocked</Chip>,
            },
          ];
          const globalDiagnostics = diagnostics.filter((diagnostic) => diagnostic.nodeId === "");
          const orphanDiagnostics = diagnostics.filter((diagnostic) => diagnostic.nodeId !== "" && !routes.some((route) => route.nodeId === diagnostic.nodeId && (diagnostic.entryId === undefined || diagnostic.entryId === route.entryId) && (diagnostic.path === undefined || diagnostic.path === route.pathname)));
          return (
            <>
              {globalDiagnostics.length || orphanDiagnostics.length ? (
                <div class="sg-sitemapper-route-preview__diagnostics">
                  {globalDiagnostics.map((diagnostic) => diagnosticBanner(diagnostic))}
                  {orphanDiagnostics.map((diagnostic) => diagnosticBanner(diagnostic))}
                </div>
              ) : null}
              <div class="sg-sitemapper-route-preview__table">
                <DataTable
                  caption={`${current.name} concrete routes`}
                  density="compact"
                  columns={columns}
                  rows={routes}
                  rowKey={routeIdentity}
                  rowActions={(route) => <>
                    {hostDocumentPreviewConfigured && statusFor(route, diagnostics) === "ready" ?
                      <Rebuild value={provider}>{(id) => {
                        const href = id && destination({
                          route: "composer", mode: "page", sitemapProviderId: id, sitemapId: current.id, pageId: route.nodeId, visitorUrl: route.pathname,
                        });
                        return href ? <a on:click={() => flush?.()} href={href}>Open page</a> : null;
                      }}</Rebuild> : null}
                    <Button size="xs" variant="ghost" aria-pressed={computed(() => (selectedId.value === route.nodeId ? "true" : "false"))} on:click={() => onSelect(route.nodeId)}>Inspect</Button>
                  </>}
                  rowDetail={(route) => {
                    const details = routeDiagnostics(route, diagnostics);
                    return details.length ? <div class="sg-sitemapper-route-preview__row-detail">{details.map((diagnostic) => <button type="button" class="sg-sitemapper-diagnostic-link" on:click={() => inspect(diagnostic)}>{diagnostic.message}</button>)}</div> : null;
                  }}
                  empty={<p>No concrete routes are currently derived.</p>}
                />
              </div>
            </>
          );
        }}</Rebuild>
      </PaneBody>
    </Pane>
  );
}

export default RoutePreviewPane;
