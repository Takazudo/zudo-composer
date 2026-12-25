// The elements of the page on screen that show Entries, by the places the site
// index names. Every rendered root carries the id of the compiled node it was
// drawn for, so nothing here depends on how a host writes its markup.

import type { Placement, PlacementArea, SiteIndex } from "../site-index";
import { fieldElement } from "./field-element";

const TARGET_ATTRIBUTE = "data-composer-target";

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
  /** The element inside an area that shows one field, or null when it cannot be told. */
  field(area: PageArea, fieldId: string): Element | null;
}

export function readPageAreas(document: Document, index: SiteIndex, pathname: string): PageAreas {
  const drawn = new Map<string, Element[]>();
  for (const element of document.querySelectorAll(`[${TARGET_ATTRIBUTE}]`)) {
    const id = element.getAttribute(TARGET_ATTRIBUTE)!;
    drawn.set(id, [...drawn.get(id) ?? [], element]);
  }
  const children = new Map<string, string[]>();
  for (const target of index.targets(pathname)) {
    if (target.parentRenderedNodeId !== null) children.set(target.parentRenderedNodeId, [...children.get(target.parentRenderedNodeId) ?? [], target.renderedNodeId]);
  }
  /** A component without an element of its own shows as what its children drew. */
  const elementsOf = (nodeId: string): readonly Element[] => drawn.get(nodeId) ?? (children.get(nodeId) ?? []).flatMap(elementsOf);
  const areas: PageArea[] = [];
  const byElement = new Map<Element, PageArea[]>();
  for (const { entry, placement } of index.placementsOn(pathname)) for (const area of placement.areas) {
    const elements = elementsOf(area.nodeId);
    if (!elements.length) continue;
    const found = { entry, placement, area, elements };
    areas.push(found);
    for (const element of elements) byElement.set(element, [...byElement.get(element) ?? [], found]);
  }
  return {
    areas,
    at: (element) => byElement.get(element) ?? [],
    field({ entry, area }, fieldId) {
      const info = index.entry(entry);
      const definition = info && index.type(info.type)?.model.document.fields.find((field) => field.id === fieldId);
      if (!info || !definition) return null;
      for (const { nodeId } of area.fields.filter((field) => field.fieldId === fieldId)) {
        const roots = elementsOf(nodeId);
        const found = fieldElement(roots, definition, info.record.values[fieldId]) ?? roots[0];
        if (found) return found;
      }
      return null;
    },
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
    const shown = areas.field(area, fieldId);
    if (shown?.contains(target) && (!best || (best.element !== shown && best.element.contains(shown)))) best = { area, fieldId, element: shown };
  }
  if (best) return { area: best.area, fieldId: best.fieldId };
  const [first] = here;
  return first ? { area: first, fieldId: first.area.fields[0]?.fieldId } : null;
}
