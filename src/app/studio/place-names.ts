// What the parts of a page are called. A component goes by the pack's title
// unless the host names it, and content goes by the section or heading it
// stands under.

import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { RenderedTarget } from "../../site-project/rendered/targets";

/** How the host asks for its components to be named, by component id. */
export type ComponentPresentation = Readonly<Record<string, {
  /** What authors call the component, in place of the pack's title. */
  readonly name?: string;
  /** The text prop that names one use of it, such as the title of a section. */
  readonly labelProp?: string;
  /** Its label also names what follows it in the same slot, up to the next heading. */
  readonly heading?: boolean;
  /** It only arranges what it holds, so nothing is ever named after it. */
  readonly transparent?: boolean;
}>>;

/** One page's rendered components as a tree, in the order a visitor meets them. */
export interface PageNodes {
  readonly all: readonly RenderedTarget[];
  node(id: string): RenderedTarget | undefined;
  parent(node: RenderedTarget): RenderedTarget | undefined;
  children(node: RenderedTarget | null): readonly RenderedTarget[];
}

const NONE: readonly RenderedTarget[] = [];

/** Siblings follow their slot's place in the component, whatever order the slots were written in. */
export function pageNodes(targets: readonly RenderedTarget[], manifest: ComponentPackManifest): PageNodes {
  const slots = new Map(manifest.components.map((component) => [component.id, component.slots.map((slot) => slot.id)]));
  const byId = new Map(targets.map((target) => [target.renderedNodeId, target]));
  const children = new Map<string | null, RenderedTarget[]>();
  for (const target of targets) children.set(target.parentRenderedNodeId, [...children.get(target.parentRenderedNodeId) ?? [], target]);
  for (const [id, own] of children) {
    const names = slots.get(byId.get(id ?? "")?.componentId ?? "") ?? [];
    const at = (child: RenderedTarget) => { const index = names.indexOf(child.slotId ?? ""); return index === -1 ? names.length : index; };
    own.sort((left, right) => at(left) - at(right));
  }
  const all: RenderedTarget[] = [];
  const visit = (target: RenderedTarget) => { all.push(target); for (const child of children.get(target.renderedNodeId) ?? NONE) visit(child); };
  for (const root of children.get(null) ?? NONE) visit(root);
  return {
    // A target without its parent has no place in the tree; the flat list still has all of them.
    all: all.length === targets.length ? all : targets,
    node: (id) => byId.get(id),
    parent: (node) => node.parentRenderedNodeId === null ? undefined : byId.get(node.parentRenderedNodeId),
    children: (node) => children.get(node?.renderedNodeId ?? null) ?? NONE,
  };
}

export interface PlaceNames {
  /** The text this one element is named by. */
  label(node: RenderedTarget): string | undefined;
  /** What the component is called wherever it is used. */
  title(node: RenderedTarget): string;
  /** The text of a component that serves as a heading. */
  heading(node: RenderedTarget): string | undefined;
  transparent(node: RenderedTarget): boolean;
  /**
   * The nearest heading above an element or named section around it, else the
   * component that holds it. A name equal to `except` is passed over: a place
   * called like the Entry it shows says nothing.
   */
  around(nodes: PageNodes, node: RenderedTarget, except?: string): { readonly label?: string; readonly holder?: string };
}

export function createPlaceNames(manifest: ComponentPackManifest, components: ComponentPresentation): PlaceNames {
  const titles = new Map(manifest.components.map((component) => [component.id, component.title]));
  const label = (node: RenderedTarget) => {
    const prop = components[node.componentId]?.labelProp;
    const value = prop ? node.props[prop] : undefined;
    return typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : undefined;
  };
  const title = (node: RenderedTarget) => components[node.componentId]?.name ?? titles.get(node.componentId) ?? node.componentId;
  const heading = (node: RenderedTarget) => components[node.componentId]?.heading ? label(node) : undefined;
  const transparent = (node: RenderedTarget) => components[node.componentId]?.transparent === true;
  return {
    label, title, heading, transparent,
    around(nodes, node, except) {
      const usable = (text: string | undefined) => (text === except ? undefined : text);
      let holder: string | undefined;
      for (let at = node; ;) {
        const parent = nodes.parent(at);
        const siblings = nodes.children(parent ?? null).filter((sibling) => sibling.slotId === at.slotId);
        for (let before = siblings.indexOf(at) - 1; before >= 0; before--) {
          const text = usable(heading(siblings[before]));
          if (text) return { label: text, holder };
        }
        if (!parent) return { holder };
        const text = usable(label(parent));
        if (text) return { label: text, holder };
        if (!holder && !transparent(parent)) holder = title(parent);
        at = parent;
      }
    },
  };
}
