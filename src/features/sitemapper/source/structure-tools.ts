// Tree search, branch scope and page counts for the read-only source structure.
// Ideas adapted from zudo-website-planner (tree-state.ts) at Takazudo/zudo-website-planner@438e9e3a.

import type { OutlineNode } from "../../../components/outline-tree";
import type { ContentAssetRef } from "../../../content/model";
import type { SitemapDocument, SitemapNode } from "../../../sitemapper/model/types";

export interface FilteredOutline {
  readonly nodes: OutlineNode[];
  /** Rows whose own title, slug or hint matched. */
  readonly matches: number;
}

const contains = (text: string | undefined, query: string) => Boolean(text?.toLowerCase().includes(query));

/**
 * Rows whose title, slug or hint contains the query, with the ancestors that
 * lead to them. A matching row keeps its whole subtree so a branch found by
 * name still shows its pages.
 */
export function filterOutline(nodes: readonly OutlineNode[], query: string): FilteredOutline {
  const q = query.trim().toLowerCase();
  if (!q) return { nodes: [...nodes], matches: 0 };
  let matches = 0;
  const visit = (items: readonly OutlineNode[]): OutlineNode[] => items.flatMap((item) => {
    const own = contains(item.title, q) || contains(item.slug, q) || contains(item.hint, q);
    if (own) matches++;
    const children = visit(item.children ?? []);
    if (own) return [{ ...item, children: children.length ? children : item.children ?? [] }];
    return children.length ? [{ ...item, kind: "group" as const, children }] : [];
  });
  const result = visit(nodes);
  return { nodes: result, matches };
}

/** Pages in the subtree, the page itself included. */
export function countPages(page: SitemapNode): number {
  return page.children.reduce((total, child) => total + countPages(child), 1);
}

export function countDocumentPages(document: SitemapDocument): number {
  return document.root.reduce((total, page) => total + countPages(page), 0);
}

export function findPage(document: SitemapDocument, id: string): SitemapNode | null {
  const stack = [...document.root];
  while (stack.length) {
    const page = stack.shift()!;
    if (page.id === id) return page;
    stack.unshift(...page.children);
  }
  return null;
}

/** Root-to-page chain, or null when the page is not in the document. */
export function pageTrail(document: SitemapDocument, id: string): SitemapNode[] | null {
  const walk = (pages: readonly SitemapNode[]): SitemapNode[] | null => {
    for (const page of pages) {
      if (page.id === id) return [page];
      const below = walk(page.children);
      if (below) return [page, ...below];
    }
    return null;
  };
  return walk(document.root);
}

export interface BranchOption {
  readonly id: string;
  readonly title: string;
  readonly pages: number;
}

/** The branches a reader can narrow to: every page that has child pages, in tree order. */
export function branchOptions(document: SitemapDocument): BranchOption[] {
  const out: BranchOption[] = [];
  const visit = (page: SitemapNode, depth: number) => {
    if (page.children.length && depth > 0) out.push({ id: page.id, title: page.title, pages: countPages(page) });
    page.children.forEach((child) => visit(child, depth + 1));
  };
  document.root.forEach((page) => visit(page, 0));
  return out;
}

/** The document with only the chosen branch as its root; the whole document for no or an unknown branch. */
export function scopeDocument(document: SitemapDocument, branchId: string | null): SitemapDocument {
  if (!branchId) return document;
  const page = findPage(document, branchId);
  return page ? { ...document, root: [page] } : document;
}

/** Outline rows narrowed to one branch row, found by id. */
export function scopeOutline(nodes: readonly OutlineNode[], rowId: string | null): OutlineNode[] {
  if (!rowId) return [...nodes];
  const stack = [...nodes];
  while (stack.length) {
    const node = stack.shift()!;
    if (node.id === rowId) return [node];
    stack.unshift(...node.children ?? []);
  }
  return [...nodes];
}

/** Adds the number of pages below each group row as its count. */
export function withPageCounts(nodes: readonly OutlineNode[]): OutlineNode[] {
  const visit = (node: OutlineNode): { node: OutlineNode; rows: number } => {
    const children = (node.children ?? []).map(visit);
    const below = children.reduce((total, child) => total + child.rows, 0);
    const next: OutlineNode = children.length
      ? { ...node, count: below, children: children.map((child) => child.node) }
      : node;
    return { node: next, rows: below + 1 };
  };
  return nodes.map((node) => visit(node).node);
}

const isAssetRef = (value: unknown): value is ContentAssetRef => {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.providerId === "string" && typeof record.assetId === "string";
};

/** Every distinct asset a content value tree refers to, in first-seen order. */
export function collectAssetRefs(values: unknown): ContentAssetRef[] {
  const seen = new Map<string, ContentAssetRef>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 32 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach((item) => visit(item, depth + 1)); return; }
    const record = value as Record<string, unknown>;
    if (isAssetRef(record.asset)) {
      const ref = record.asset;
      const id = JSON.stringify([ref.providerId, ref.assetId, ref.versionId ?? ""]);
      if (!seen.has(id)) seen.set(id, { ...ref });
    }
    for (const [key, child] of Object.entries(record)) if (key !== "asset") visit(child, depth + 1);
  };
  visit(values, 0);
  return [...seen.values()];
}
