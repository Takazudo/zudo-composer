// Where every page sits on the map: one column per level, children beside
// their parent, and families packed as closely as the ones above them allow.
// The packing follows zudo-website-planner (map/layout.ts) at Takazudo/zudo-website-planner@438e9e3a.

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Box extends Size {
  readonly x: number;
  readonly y: number;
}

/** The pages to draw. A folded page has no children here, only the number it hides. */
export interface MapTree {
  readonly path: string;
  readonly hidden: number;
  readonly children: readonly MapTree[];
}

export interface MapNode extends Box {
  readonly path: string;
  readonly parent: string | null;
  readonly hidden: number;
  /** Where the vertical line is that the page and its siblings hang on. */
  readonly trunk: number;
}

export interface MapLayout extends Size {
  /** The part of the map with pages on it, without the empty edge around them. */
  readonly pages: Box;
  /** Every page before the pages under it, as a reader would go through them. */
  readonly nodes: readonly MapNode[];
  node(path: string): MapNode | undefined;
  /** One path per page that shows children. */
  readonly lines: readonly { readonly path: string; readonly d: string }[];
}

const NODE_HEIGHT = 64;
const ROW = 82;
/** Pages of another parent keep a little more distance than siblings do. */
const FAMILY_ROW = 100;
const COLUMNS = [{ x: 30, width: 202 }, { x: 330, width: 221 }, { x: 643, width: 287 }] as const;
const DEEPER_GAP = 92;
const EDGE = { top: 29, right: 30, bottom: 33 } as const;

function column(level: number): Pick<MapNode, "x" | "width" | "trunk"> {
  const last = COLUMNS[COLUMNS.length - 1]!;
  const { x, width } = COLUMNS[level] ?? { x: last.x + (level - COLUMNS.length + 1) * (last.width + DEEPER_GAP), width: last.width };
  return { x, width, trunk: x - (level === 1 ? 48 : 45) };
}

interface Family {
  readonly tree: MapTree;
  readonly children: readonly Family[];
  /** Distance from the parent's middle to this page's. */
  offset: number;
  /** The highest and lowest middle at each level, measured from this page's own. */
  readonly high: readonly number[];
  readonly low: readonly number[];
}

/** Siblings one under the other, centred on their parent. */
function stack(trees: readonly MapTree[]): Pick<Family, "children" | "high" | "low"> {
  const high: number[] = [];
  const low: number[] = [];
  const children = trees.map((tree): Family => {
    const below = stack(tree.children);
    return { tree, offset: 0, children: below.children, high: [0, ...below.high], low: [0, ...below.low] };
  });
  for (const child of children) {
    child.offset = Math.max(0, ...child.high.flatMap((top, level) => (low[level] === undefined ? [] : [low[level] + (level === 0 ? ROW : FAMILY_ROW) - top])));
    child.high.forEach((top, level) => {
      high[level] ??= top + child.offset;
      low[level] = child.low[level]! + child.offset;
    });
  }
  const middle = ((children[0]?.offset ?? 0) + (children.at(-1)?.offset ?? 0)) / 2;
  for (const child of children) child.offset -= middle;
  return { children, high: high.map((value) => value - middle), low: low.map((value) => value - middle) };
}

const middleOf = (node: MapNode) => node.y + NODE_HEIGHT / 2;

export function layoutMap(roots: readonly MapTree[]): MapLayout {
  const { children: families, high, low } = stack(roots);
  const nodes: MapNode[] = [];
  const lines: { path: string; d: string }[] = [];
  let right = 0;
  const place = ({ tree, children }: Family, level: number, middle: number, parent: string | null): MapNode => {
    const node: MapNode = { path: tree.path, parent, hidden: tree.hidden, ...column(level), y: Math.round(middle) - NODE_HEIGHT / 2, height: NODE_HEIGHT };
    nodes.push(node);
    right = Math.max(right, node.x + node.width);
    const below = children.map((child) => place(child, level + 1, middle + child.offset, tree.path));
    const first = below[0], last = below[below.length - 1];
    if (first && last) lines.push({ path: tree.path, d: [
      `M${node.x + node.width} ${middleOf(node)}H${first.trunk}`, ...(first === last ? [] : [`M${first.trunk} ${middleOf(first)}V${middleOf(last)}`]),
      ...below.map((child) => `M${child.trunk} ${middleOf(child)}H${child.x}`),
    ].join("") });
    return node;
  };
  const start = EDGE.top + NODE_HEIGHT / 2 - Math.min(0, ...high);
  for (const family of families) place(family, 0, start + family.offset, null);
  const byPath = new Map(nodes.map((node) => [node.path, node]));
  const bottom = Math.round(start + Math.max(0, ...low)) + NODE_HEIGHT / 2;
  const [{ x }] = COLUMNS;
  return {
    nodes, lines, node: (path) => byPath.get(path),
    pages: { x, y: EDGE.top, width: Math.max(0, right - x), height: bottom - EDGE.top },
    width: right + EDGE.right,
    height: bottom + EDGE.bottom,
  };
}

/** The line from the first page of the tree down to one page, or nothing for a page without a parent. */
export function trailTo(layout: MapLayout, path: string): string {
  const node = layout.node(path);
  const parent = node && node.parent !== null ? layout.node(node.parent) : undefined;
  if (!node || !parent) return "";
  return `${trailTo(layout, parent.path)}M${parent.x + parent.width} ${middleOf(parent)}H${node.trunk}V${middleOf(node)}H${node.x}`;
}
