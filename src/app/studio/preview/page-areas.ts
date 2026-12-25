// The elements of the page on screen that show Entries, by the places the site
// index names. Every rendered root carries the id of the compiled node it was
// drawn for, so nothing here depends on how a host writes its markup.

import type { Placement, PlacementArea, SiteIndex } from "../site-index";
import { fieldElement } from "./field-element";

export const TARGET_ATTRIBUTE = "data-composer-target";

/** One area of one place, with the elements it is drawn as. */
export interface PageArea {
  readonly entry: string;
  readonly placement: Placement;
  readonly area: PlacementArea;
  readonly elements: readonly Element[];
}

export interface PageAreas {
  readonly areas: readonly PageArea[];
  /** The areas drawn as exactly this element, in page order. */
  at(element: Element): readonly PageArea[];
  /** The element inside an area that shows one field and no other, or null when it cannot be told. */
  own(area: PageArea, fieldId: string): Element | null;
  /** The same, or else the component the field goes into. */
  field(area: PageArea, fieldId: string): Element | null;
  /** What one component of the page was drawn as. */
  elements(nodeId: string): readonly Element[];
}

export function readPageAreas(document: Document, index: SiteIndex, pathname: string): PageAreas {
  const drawn = new Map<string, Element[]>();
  for (const element of document.querySelectorAll(`[${TARGET_ATTRIBUTE}]`)) {
    const id = element.getAttribute(TARGET_ATTRIBUTE)!;
    drawn.set(id, [...drawn.get(id) ?? [], element]);
  }
  const nodes = index.nodes(pathname);
  /** A component without an element of its own shows as what its children drew. */
  const elementsOf = (nodeId: string): readonly Element[] => {
    const node = nodes.node(nodeId);
    return drawn.get(nodeId) ?? (node ? nodes.children(node).flatMap((child) => elementsOf(child.renderedNodeId)) : []);
  };
  const areas: PageArea[] = [];
  const byElement = new Map<Element, PageArea[]>();
  for (const { entry, placement } of index.placementsOn(pathname)) for (const area of placement.areas) {
    const elements = elementsOf(area.nodeId);
    if (!elements.length) continue;
    const found = { entry, placement, area, elements };
    areas.push(found);
    for (const element of elements) byElement.set(element, [...byElement.get(element) ?? [], found]);
  }
  const own = ({ entry, area }: PageArea, fieldId: string): Element | null => {
    const info = index.entry(entry);
    const definition = info && index.type(info.type)?.model.document.fields.find((field) => field.id === fieldId);
    if (!info || !definition) return null;
    for (const { nodeId } of area.fields.filter((field) => field.fieldId === fieldId)) {
      const roots = elementsOf(nodeId);
      const alone = area.fields.every((field) => field.nodeId !== nodeId || field.fieldId === fieldId);
      const found = fieldElement(roots, definition, info.record.values[fieldId]) ?? (alone ? roots[0] : undefined);
      if (found) return found;
    }
    return null;
  };
  return {
    areas,
    elements: elementsOf,
    at: (element) => byElement.get(element) ?? [],
    own,
    field: (area, fieldId) => own(area, fieldId) ?? area.area.fields.flatMap((field) => (field.fieldId === fieldId ? elementsOf(field.nodeId) : []))[0] ?? null,
  };
}

/** The areas of the innermost marked element around `target`. */
export function areasAround(areas: PageAreas, target: Element): readonly PageArea[] {
  for (let element: Element | null = target; element; element = element.parentElement) {
    const here = areas.at(element);
    if (here.length) return here;
  }
  return [];
}

/** The field whose element was hit, and so which of the areas drawn there is meant. */
export function fieldUnder(areas: PageAreas, here: readonly PageArea[], target: Element): { readonly area: PageArea; readonly fieldId?: string } | null {
  let best: { area: PageArea; fieldId: string; element: Element } | undefined;
  for (const area of here) for (const { fieldId } of area.area.fields) {
    const shown = areas.own(area, fieldId);
    if (shown?.contains(target) && (!best || (best.element !== shown && best.element.contains(shown)))) best = { area, fieldId, element: shown };
  }
  if (best) return { area: best.area, fieldId: best.fieldId };
  const [first] = here;
  return first ? { area: first, fieldId: first.area.fields[0]?.fieldId } : null;
}
