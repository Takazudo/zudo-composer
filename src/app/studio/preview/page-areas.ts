// The elements of the page on screen that show Entries, by the places the site
// index names. Every rendered root carries the id of the compiled node it was
// drawn for, so nothing here depends on how a host writes its markup.

import type { Placement, PlacementArea, SiteIndex } from "../site-index";
import { standInText } from "../stand-in";
import { fieldElement, spellsText } from "./field-element";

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
  /** The field to open where nothing tells which one was meant: the first of its type with words here. */
  first(area: PageArea): string | undefined;
  /** Whether an element shows the words of one field and nothing else. */
  spells(area: PageArea, fieldId: string, element: Element): boolean;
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
  /** A field with what the page shows of it. */
  const read = (entry: string, fieldId: string) => {
    const info = index.entry(entry);
    const definition = info && index.type(info.type)?.model.document.fields.find((field) => field.id === fieldId);
    if (!info || !definition) return null;
    const value = info.record.values[fieldId];
    return { definition, value: standInText(definition, value) ?? value };
  };
  const own = ({ entry, area }: PageArea, fieldId: string): Element | null => {
    const field = read(entry, fieldId);
    if (!field) return null;
    for (const { nodeId } of area.fields.filter((candidate) => candidate.fieldId === fieldId)) {
      const roots = elementsOf(nodeId);
      const alone = area.fields.every((candidate) => candidate.nodeId !== nodeId || candidate.fieldId === fieldId);
      const found = fieldElement(roots, field.definition, field.value) ?? (alone ? roots[0] : undefined);
      if (found) return found;
    }
    return null;
  };
  return {
    areas,
    elements: elementsOf,
    at: (element) => byElement.get(element) ?? [],
    own,
    first(area) {
      const type = index.type(index.entry(area.entry)?.type ?? "");
      const fields = type?.model.document.fields.filter(({ id }) => area.area.fields.some(({ fieldId }) => fieldId === id)) ?? [];
      return (fields.find(({ id }) => own(area, id)) ?? fields[0])?.id;
    },
    spells: ({ entry }, fieldId, element) => { const field = read(entry, fieldId); return field !== null && spellsText(element, field.definition, field.value); },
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

interface AreaField {
  readonly area: PageArea;
  readonly fieldId: string;
}

/** The field with the innermost of the elements around `element`. */
function closest(fields: readonly AreaField[], element: Element, drawn: (field: AreaField) => readonly Element[]): AreaField | undefined {
  let best: { field: AreaField; shown: Element } | undefined;
  for (const field of fields) for (const shown of drawn(field)) {
    if (shown.contains(element) && (!best || (best.shown !== shown && best.shown.contains(shown)))) best = { field, shown };
  }
  return best?.field;
}

/**
 * The field that was hit, and so which of the areas drawn there is meant.
 * `under` holds what lies under the pointer, the topmost first.
 */
export function fieldUnder(areas: PageAreas, here: readonly PageArea[], under: readonly Element[]): { readonly area: PageArea; readonly fieldId?: string } | null {
  const fields = here.flatMap((area) => area.area.fields.map(({ fieldId }) => ({ area, fieldId })));
  const own = ({ area, fieldId }: AreaField) => [areas.own(area, fieldId) ?? []].flat();
  const component = ({ area, fieldId }: AreaField) => area.area.fields.flatMap((field) => (field.fieldId === fieldId ? areas.elements(field.nodeId) : []));
  for (const element of under.filter((candidate) => here.some((area) => area.elements.some((root) => root.contains(candidate))))) {
    // A link shows both its address and its words, and the same words can stand on the page more than once.
    const spelled = fields.filter(({ area, fieldId }) => areas.spells(area, fieldId, element));
    const hit = closest(spelled, element, own) ?? closest(spelled, element, component) ?? spelled[0] ?? closest(fields, element, own);
    if (hit) return hit;
  }
  const [first] = here;
  return first ? { area: first, fieldId: areas.first(first) } : null;
}
