import { renderAssetDownloadMarkdown } from "../../components/asset-download-markdown";
import { resolveComponentNode, type ComponentManifest, type JsonObject, type JsonValue, type TrustedComponentPack } from "@zudo-composer/component-contract";
import { ErrorBoundary, h, type Child, type Component } from "@takazudo/zfb/zudo-react";
import type { CompositionDocument, CompositionNode } from "../../composer/model/types";
import { validateNodeProps } from "../../composer/model/node-props";
import type { SiteCompiledRouteComposition } from "../../site-project/compiler";
import { safeDeliveryHref, type DeliveryBasePath } from "./routing";

export interface DeliveryComponentError { nodeId: string; componentId: string; error: unknown }
export interface DeliveryRuntimeProps {
  composition: SiteCompiledRouteComposition;
  pack: TrustedComponentPack;
  onComponentError?: (detail: DeliveryComponentError) => void;
  basePath?: DeliveryBasePath;
  /** Trusted server renderers wrap a node's output, e.g. to mark preview targets. */
  decorateNode?: (rendered: Child, node: CompositionNode) => Child;
}

type Schema = { type?: string; schema?: Schema; fields?: readonly { key: string; schema: Schema }[]; items?: Schema | readonly Schema[] };

function schemaValue(schema: Schema): Schema { return schema.schema ?? schema; }

function rewriteSchemaValue(value: JsonValue, schema: Schema, key?: string, basePath: DeliveryBasePath = "/site"): JsonValue | undefined {
  schema = schemaValue(schema);
  if (key === "href" && schema.type === "string" && typeof value === "string") return safeDeliveryHref(value, basePath);
  if (schema.type === "object" && value !== null && !Array.isArray(value) && typeof value === "object") {
    const source = value as JsonObject;
    const result: Record<string, JsonValue> = {};
    for (const field of schema.fields ?? []) if (Object.hasOwn(source, field.key)) {
      const next = rewriteSchemaValue(source[field.key]!, field.schema, field.key, basePath);
      if (next !== undefined) result[field.key] = next;
    }
    return result;
  }
  if (schema.type === "array" && Array.isArray(value) && schema.items && !Array.isArray(schema.items)) {
    return value.flatMap((item) => { const next = rewriteSchemaValue(item, schemaValue(schema.items as Schema), undefined, basePath); return next === undefined ? [] : [next]; });
  }
  if (schema.type === "tuple" && Array.isArray(value) && Array.isArray(schema.items)) {
    const items = schema.items;
    return value.flatMap((item, index) => { const next = rewriteSchemaValue(item, items[index] as Schema, undefined, basePath); return next === undefined ? [] : [next]; });
  }
  return value;
}

export function projectTrustedProps(node: CompositionNode, definition: ComponentManifest, basePath: DeliveryBasePath = "/site"): Record<string, unknown> | null {
  if (!validateNodeProps(node, definition).ok) return null;
  const props: Record<string, unknown> = { ...definition.defaults };
  const fields = new Map(definition.fields.map((field) => [field.prop, field]));
  const statics = new Set((definition.staticProps ?? []).map(({ prop }) => prop));
  for (const field of definition.fields) if (Object.hasOwn(props, field.prop)) {
    const next = rewriteSchemaValue(props[field.prop] as JsonValue, field.schema as Schema, field.prop, basePath);
    if (next === undefined) delete props[field.prop]; else props[field.prop] = next;
  }
  for (const [key, value] of Object.entries(node.props)) {
    const field = fields.get(key);
    if (field) {
      const next = rewriteSchemaValue(value, field.schema as Schema, key, basePath);
      if (next === undefined) delete props[key]; else props[key] = next;
    } else if (statics.has(key) && Object.hasOwn(definition.defaults, key)) props[key] = definition.defaults[key];
  }
  return props;
}

/**
 * Isolates one node: a throw from its component, its adapter or a descendant
 * reports once and leaves a status message in that node's place. Pack
 * components render synchronously from plain props, so setup and render are
 * the only places they can throw.
 */
function NodeErrorBoundary({ detail, report, children }: { detail: Omit<DeliveryComponentError, "error">; report?: (detail: DeliveryComponentError) => void; children: () => Child }): Child {
  return <ErrorBoundary children={children} fallback={(error) => {
    report?.({ ...detail, error });
    return <div class="site-delivery__component-error" role="status">This part of the page could not be displayed.</div>;
  }} />;
}

function BlockedNode({ message }: { message: string }): Child {
  return <div class="site-delivery__component-error" role="status">{message}</div>;
}

interface RuntimeNodeProps {
  node: CompositionNode;
  pack: TrustedComponentPack;
  outlet?: { parentId: string; slotId: string; children: readonly CompositionNode[] };
  report?: (detail: DeliveryComponentError) => void;
  basePath: DeliveryBasePath;
  decorate?: DeliveryRuntimeProps["decorateNode"];
}

function RuntimeInvocation({ runtime, props }: { runtime: ReturnType<typeof resolveComponentNode> extends infer T ? T : never; props: Record<string, unknown> }): Child {
  if (runtime.status !== "resolved") return null;
  return renderAssetDownloadMarkdown(runtime.definition, props, (chunk) => runtime.runtime.adapters?.render ? runtime.runtime.adapters.render(chunk) as Child : h(runtime.runtime.component as Component<Record<string, unknown>>, chunk));
}

function RuntimeNode({ node, pack, outlet, report, basePath, decorate }: RuntimeNodeProps): Child {
  const resolved = resolveComponentNode(node, pack);
  if (resolved.status !== "resolved") return <BlockedNode message="An unavailable page component was blocked." />;
  const props = projectTrustedProps(node, resolved.definition, basePath);
  if (!props) return <BlockedNode message="An invalid page component was blocked." />;
  const slots = new Map(resolved.definition.slots.map((slot) => [slot.id, slot]));
  if (Object.keys(node.slots).some((slotId) => !slots.has(slotId))) return <BlockedNode message="An invalid page component was blocked." />;
  for (const [slotId, children] of Object.entries(node.slots)) {
    const slot = slots.get(slotId)!;
    if ((slot.cardinality === "single" && children.length > 1) || (slot.accepts && children.some((child) => !slot.accepts!.includes(child.componentId)))) return <BlockedNode message="An invalid page component was blocked." />;
  }
  for (const slot of resolved.definition.slots) {
    const projected = outlet?.parentId === node.id && outlet.slotId === slot.id;
    const source = projected ? outlet.children : node.slots[slot.id] ?? [];
    if ((slot.cardinality === "single" && source.length > 1) || (slot.accepts && source.some((child) => !slot.accepts!.includes(child.componentId)))) return <BlockedNode message="An invalid page component was blocked." />;
    const children = source.map((child) => <RuntimeNode node={child} pack={pack} outlet={projected ? undefined : outlet} report={report} basePath={basePath} decorate={decorate} />);
    props[slot.prop] = slot.cardinality === "single" ? children[0] : children;
  }
  const rendered = <NodeErrorBoundary detail={{ nodeId: node.id, componentId: node.componentId }} report={report}>{() => <RuntimeInvocation runtime={resolved} props={props} />}</NodeErrorBoundary>;
  return decorate ? decorate(rendered, node) : rendered;
}

function verifiedLinkedView(composition: SiteCompiledRouteComposition, pack: TrustedComponentPack): { document: CompositionDocument; outlet?: RuntimeNodeProps["outlet"] } | null {
  if (!composition.linkedSource) return { document: composition.document };
  const linked = composition.linkedSource;
  const publication = linked.document.publication;
  const binding = composition.document.binding;
  const owners: CompositionNode[] = [];
  const visit = (nodes: readonly CompositionNode[]): void => { for (const node of nodes) { if (node.id === linked.outlet.target.parentId) owners.push(node); Object.values(node.slots).forEach(visit); } };
  visit(linked.document.root);
  const target = owners[0];
  const targetResolution = target ? resolveComponentNode(target, pack) : undefined;
  if (publication?.kind !== "global-template"
    || publication.outlet.id !== linked.outlet.id
    || publication.outlet.target.parentId !== linked.outlet.target.parentId
    || publication.outlet.target.slotId !== linked.outlet.target.slotId
    || binding?.sourceRecordId !== linked.ref.recordId
    || binding.outletId !== linked.outlet.id
    || owners.length !== 1
    || targetResolution?.status !== "resolved"
    || !targetResolution.definition.slots.some(({ id }) => id === linked.outlet.target.slotId)
    || composition.local.providerId !== linked.ref.providerId) return null;
  return { document: linked.document, outlet: { ...linked.outlet.target, children: composition.document.root } };
}

export function DeliveryRuntime({ composition, pack, onComponentError, basePath = "/site", decorateNode }: DeliveryRuntimeProps): Child {
  const view = verifiedLinkedView(composition, pack);
  if (!view) return <BlockedNode message="This page template could not be verified." />;
  return <>{view.document.root.map((node) => <RuntimeNode node={node} pack={pack} outlet={view.outlet} report={onComponentError} basePath={basePath} decorate={decorateNode} />)}</>;
}
