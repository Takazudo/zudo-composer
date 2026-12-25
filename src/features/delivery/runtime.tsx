import { renderAssetDownloadMarkdown } from "../../components/asset-download-markdown";
import { resolveComponentNode, type ComponentManifest, type JsonObject, type JsonValue, type TrustedComponentPack } from "@zudo-composer/component-contract";
import { computed, ErrorBoundary, For, h, type Child, type Component, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { CompositionNode } from "../../composer/model/types";
import { validateNodeProps } from "../../composer/model/node-props";
import { Keyed } from "../../runtime";
import type { SiteCompiledRouteComposition } from "../../site-project/compiler";
import { safeDeliveryHref, type DeliveryBasePath } from "./routing";

export interface DeliveryComponentError { nodeId: string; componentId: string; error: unknown }
interface DeliveryOptions {
  pack: TrustedComponentPack;
  onComponentError?: (detail: DeliveryComponentError) => void;
  basePath?: DeliveryBasePath;
  /** Trusted renderers wrap a node's output, e.g. to mark preview targets. */
  decorateNode?: (rendered: Child, node: CompositionNode) => Child;
}
export interface DeliveryRuntimeProps extends DeliveryOptions { composition: SiteCompiledRouteComposition }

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

interface RuntimeNodeProps extends DeliveryOptions {
  node: CompositionNode;
  drawChild: (child: CompositionNode, slotId: string, index: number) => Child;
}

function RuntimeInvocation({ runtime, props }: { runtime: ReturnType<typeof resolveComponentNode> extends infer T ? T : never; props: Record<string, unknown> }): Child {
  if (runtime.status !== "resolved") return null;
  return renderAssetDownloadMarkdown(runtime.definition, props, (chunk) => runtime.runtime.adapters?.render ? runtime.runtime.adapters.render(chunk) as Child : h(runtime.runtime.component as Component<Record<string, unknown>>, chunk));
}

function RuntimeNode({ node, pack, onComponentError, basePath, decorateNode, drawChild }: RuntimeNodeProps): Child {
  const resolved = resolveComponentNode(node, pack);
  if (resolved.status !== "resolved") return <BlockedNode message="An unavailable page component was blocked." />;
  const props = projectTrustedProps(node, resolved.definition, basePath);
  if (!props) return <BlockedNode message="An invalid page component was blocked." />;
  const slots = new Map(resolved.definition.slots.map((slot) => [slot.id, slot]));
  for (const [slotId, children] of Object.entries(node.slots)) {
    const slot = slots.get(slotId);
    if (!slot || (slot.cardinality === "single" && children.length > 1) || (slot.accepts && children.some((child) => !slot.accepts!.includes(child.componentId)))) return <BlockedNode message="An invalid page component was blocked." />;
  }
  for (const slot of resolved.definition.slots) {
    const children = (node.slots[slot.id] ?? []).map((child, index) => drawChild(child, slot.id, index));
    props[slot.prop] = slot.cardinality === "single" ? children[0] : children;
  }
  const rendered = <NodeErrorBoundary detail={{ nodeId: node.id, componentId: node.componentId }} report={onComponentError}>{() => <RuntimeInvocation runtime={resolved} props={props} />}</NodeErrorBoundary>;
  return decorateNode ? decorateNode(rendered, node) : rendered;
}

/** The page as one tree, with its own nodes in the outlet of a linked template; null when that link cannot be verified. */
export function deliveryTree(composition: SiteCompiledRouteComposition, pack: TrustedComponentPack): readonly CompositionNode[] | null {
  const linked = composition.linkedSource;
  if (!linked) return composition.document.root;
  const { parentId, slotId } = linked.outlet.target;
  const publication = linked.document.publication;
  const binding = composition.document.binding;
  const owners: CompositionNode[] = [];
  const fill = (nodes: readonly CompositionNode[]): CompositionNode[] => nodes.map((node) => {
    const slots = Object.fromEntries(Object.entries(node.slots).map(([id, children]) => [id, fill(children)]));
    if (node.id !== parentId) return { ...node, slots };
    owners.push(node);
    return { ...node, slots: { ...slots, [slotId]: composition.document.root } };
  });
  const root = fill(linked.document.root);
  const targetResolution = owners[0] ? resolveComponentNode(owners[0], pack) : undefined;
  if (publication?.kind !== "global-template"
    || publication.outlet.id !== linked.outlet.id
    || publication.outlet.target.parentId !== parentId
    || publication.outlet.target.slotId !== slotId
    || binding?.sourceRecordId !== linked.ref.recordId
    || binding.outletId !== linked.outlet.id
    || owners.length !== 1
    || targetResolution?.status !== "resolved"
    || !targetResolution.definition.slots.some(({ id }) => id === slotId)
    || composition.local.providerId !== linked.ref.providerId) return null;
  return root;
}

export function DeliveryRuntime({ composition, basePath = "/site", ...options }: DeliveryRuntimeProps): Child {
  const root = deliveryTree(composition, options.pack);
  if (!root) return <BlockedNode message="This page template could not be verified." />;
  const draw = (node: CompositionNode): Child => <RuntimeNode {...options} node={node} basePath={basePath} drawChild={draw} />;
  return <>{root.map(draw)}</>;
}

/** Everything a node's own output depends on. What happens further down is the business of the nodes there. */
function nodeSignature(node: CompositionNode): string {
  return JSON.stringify([node.id, node.componentId, node.props, Object.entries(node.slots).map(([slotId, children]) => [slotId, children.map((child) => child.id)])]);
}

export interface LiveDeliveryRuntimeProps extends DeliveryOptions { root: ReadonlySignal<readonly CompositionNode[]> }

/**
 * A page that follows its tree. Only a node whose own values changed is drawn
 * again, so scroll positions, loaded images and opened parts elsewhere stay.
 */
export function LiveDeliveryRuntime({ root, basePath = "/site", ...options }: LiveDeliveryRuntimeProps): Child {
  const draw = (node: ReadonlySignal<CompositionNode>): Child => (
    <Keyed value={node} by={nodeSignature}>{(current) => (
      <RuntimeNode {...options} node={current.value} basePath={basePath}
        drawChild={(child, slotId, index) => draw(computed(() => current.value.slots[slotId]?.[index] ?? child))} />
    )}</Keyed>
  );
  return <For each={root} by={(node) => node.id}>{(node) => draw(node)}</For>;
}
