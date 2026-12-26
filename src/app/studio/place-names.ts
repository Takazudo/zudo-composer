// What the parts of a page are called. A component goes by the pack's title
// unless the host names it, and content goes by the section or heading it
// stands under.

import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { RenderedTarget } from "../../site-project/rendered/targets";
import { groupBy } from "../../shared/group-by";

/** How the host asks for its components to be named, by component id. */
export type ComponentPresentation = Readonly<Record<string, {
  /** What authors call the component, in place of the pack's title. */
  readonly name?: string;
  /** What authors call the spot on the page where it stands, such as "Prices". `{section}` stands for the name of the section around it. */
  readonly place?: string;
  /** By prop, what authors call the spot of one of its texts, such as the note under the prices. */
  readonly propPlaces?: Readonly<Record<string, string>>;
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
const SECTION = "{section}";

/** Siblings follow their slot's place in the component, whatever order the slots were written in. */
export function pageNodes(targets: readonly RenderedTarget[], manifest: ComponentPackManifest): PageNodes {
  const slots = new Map(manifest.components.map((component) => [component.id, component.slots.map((slot) => slot.id)]));
  const byId = new Map(targets.map((target) => [target.renderedNodeId, target]));
  const children = new Map([...groupBy(targets, (target) => target.parentRenderedNodeId)].map(([id, own]) => {
    const names = slots.get(byId.get(id ?? "")?.componentId ?? "") ?? [];
    const at = (child: RenderedTarget) => { const index = names.indexOf(child.slotId ?? ""); return index === -1 ? names.length : index; };
    return [id, [...own].sort((left, right) => at(left) - at(right))] as const;
  }));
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
  /** The name the host gave the spot where it stands. */
  place(nodes: PageNodes, node: RenderedTarget): string | undefined;
  /** That name comes from the section, so the spot is a part of it rather than one of its own. */
  accompanies(node: RenderedTarget): boolean;
  /** The names the host gave the spots of single props. */
  propPlaces(node: RenderedTarget): Readonly<Record<string, string>>;
  /** What it is called by itself: its place, the text that names it, or both. */
  own(nodes: PageNodes, node: RenderedTarget, except?: string): string | undefined;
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
  const accompanies = (node: RenderedTarget) => components[node.componentId]?.place?.includes(SECTION) === true;
  const title = (node: RenderedTarget) => components[node.componentId]?.name ?? (accompanies(node) ? undefined : components[node.componentId]?.place) ?? titles.get(node.componentId) ?? node.componentId;
  const heading = (node: RenderedTarget) => components[node.componentId]?.heading ? label(node) : undefined;
  const transparent = (node: RenderedTarget) => components[node.componentId]?.transparent === true;
  const place = (nodes: PageNodes, node: RenderedTarget): string | undefined => {
    const name = components[node.componentId]?.place;
    if (!name || !accompanies(node)) return name;
    const { label: section } = around(nodes, node);
    return section && name.replace(SECTION, section);
  };
  const headings = new WeakMap<PageNodes, ReadonlyMap<RenderedTarget, RenderedTarget | undefined>>();
  /** The heading above each element in its slot. */
  const headingsOf = (nodes: PageNodes) => {
    const known = headings.get(nodes);
    if (known) return known;
    const above = new Map<RenderedTarget, RenderedTarget | undefined>();
    for (const parent of [null, ...nodes.all]) {
      const last = new Map<string | null, RenderedTarget>();
      for (const child of nodes.children(parent)) {
        above.set(child, last.get(child.slotId));
        if (heading(child)) last.set(child.slotId, child);
      }
    }
    headings.set(nodes, above);
    return above;
  };
  const around: PlaceNames["around"] = (nodes, node, except) => {
    const usable = (text: string | undefined) => (text === except ? undefined : text);
    const above = headingsOf(nodes);
    let holder: string | undefined;
    for (let at = node; ;) {
      for (let before = above.get(at); before; before = above.get(before)) {
        const text = usable(heading(before));
        if (text) return { label: text, holder };
      }
      const parent = nodes.parent(at);
      if (!parent) return { holder };
      const text = usable(label(parent)) ?? place(nodes, parent);
      if (text) return { label: text, holder };
      if (!holder && !transparent(parent)) holder = title(parent);
      at = parent;
    }
  };
  return {
    label, title, heading, transparent, place, accompanies, around,
    propPlaces: (node) => components[node.componentId]?.propPlaces ?? {},
    own(nodes, node, except) {
      const text = label(node);
      return [place(nodes, node), text === except ? undefined : text].filter(Boolean).join(" · ") || undefined;
    },
  };
}
