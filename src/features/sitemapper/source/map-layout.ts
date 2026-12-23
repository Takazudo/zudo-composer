// Automatic left-to-right layout for the read-only source map: depth is the column,
// leaves stack in tree order and each parent sits at the middle of its children.
// The auto-laid-out, read-only map idea follows zudo-website-planner (map/layout.ts) at Takazudo/zudo-website-planner@438e9e3a.

import type { SitemapDocument, SitemapNode } from "../../../sitemapper/model/types";

export const MAP_NODE_WIDTH = 200;
export const MAP_NODE_HEIGHT = 64;
/** Extra height of a collection node, which draws a stack of cards. */
export const MAP_COLLECTION_EXTRA = 8;
const COLUMN_GAP = 56;
const ROW_GAP = 16;
const PADDING = 24;

export type MapNodeKind = "home" | "branch" | "page" | "collection" | "unassigned";

export interface MapNodeBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly kind: MapNodeKind;
  readonly parentId: string | null;
}

export interface MapEdge {
  readonly id: string;
  readonly path: string;
}

export interface SourceMapLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly MapNodeBox[];
  readonly edges: readonly MapEdge[];
}

function kindOf(page: SitemapNode, depth: number, entries: number): MapNodeKind {
  if (depth === 0) return "home";
  if (entries > 0) return "collection";
  if (page.children.length) return "branch";
  return page.source.kind === "unassigned" ? "unassigned" : "page";
}

/**
 * @param collections Mapping-expanded entry count per page id. A page with a
 *   count is drawn as one stacked collection node rather than one node per entry.
 */
export function layoutSourceMap(document: SitemapDocument, collections: ReadonlyMap<string, number> = new Map()): SourceMapLayout {
  const nodes: MapNodeBox[] = [];
  const edges: MapEdge[] = [];
  let cursor = PADDING;
  let maxDepth = 0;
  const place = (page: SitemapNode, depth: number, parentId: string | null): MapNodeBox => {
    maxDepth = Math.max(maxDepth, depth);
    const entries = collections.get(page.id) ?? 0;
    const kind = kindOf(page, depth, entries);
    const height = MAP_NODE_HEIGHT + (kind === "collection" ? MAP_COLLECTION_EXTRA : 0);
    const x = PADDING + depth * (MAP_NODE_WIDTH + COLUMN_GAP);
    const children = page.children.map((child) => place(child, depth + 1, page.id));
    let y: number;
    if (children.length) {
      const first = children[0]!;
      const last = children.at(-1)!;
      y = (first.y + last.y + last.height) / 2 - height / 2;
    } else {
      y = cursor;
      cursor += height + ROW_GAP;
    }
    const box: MapNodeBox = { id: page.id, x, y, width: MAP_NODE_WIDTH, height, depth, kind, parentId };
    nodes.push(box);
    for (const child of children) {
      const startX = x + MAP_NODE_WIDTH;
      const startY = y + height / 2;
      const endY = child.y + child.height / 2;
      const middle = startX + COLUMN_GAP / 2;
      edges.push({ id: `${page.id}->${child.id}`, path: `M${startX} ${startY}H${middle}V${endY}H${child.x}` });
    }
    return box;
  };
  document.root.forEach((page) => place(page, 0, null));
  const bottom = nodes.reduce((value, node) => Math.max(value, node.y + node.height), 0);
  return {
    width: nodes.length ? PADDING * 2 + (maxDepth + 1) * MAP_NODE_WIDTH + maxDepth * COLUMN_GAP : 0,
    height: nodes.length ? bottom + PADDING : 0,
    nodes: nodes.sort((a, b) => a.y - b.y || a.x - b.x),
    edges,
  };
}

export const MIN_MAP_ZOOM = 0.25;
export const MAX_MAP_ZOOM = 2;

export function clampMapZoom(zoom: number): number {
  return Math.min(MAX_MAP_ZOOM, Math.max(MIN_MAP_ZOOM, Math.round(zoom * 100) / 100));
}

/** The zoom that shows the whole layout inside the viewport, never above 100%. */
export function fitMapZoom(viewportWidth: number, viewportHeight: number, layout: Pick<SourceMapLayout, "width" | "height">): number {
  if (!layout.width || !layout.height || viewportWidth <= 0 || viewportHeight <= 0) return 1;
  return clampMapZoom(Math.min(1, viewportWidth / layout.width, viewportHeight / layout.height));
}
