// A page as the blocks a visitor would name: what every page shares, then the
// page's own sections, each with the content it shows and the components it is
// made of. Containers that only arrange other components never get a block.

import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { LineIconName } from "../../../components/icons/line-icon";
import type { MappingCollectionQuery } from "../../../mapping/model";
import type { SiteProject } from "../../../site-project/model/types";
import type { RenderedTarget } from "../../../site-project/rendered/targets";
import { plainText } from "../entry-text";
import { createPlaceNames, type ComponentPresentation, type PageNodes } from "../place-names";
import type { SiteIndex, TypeInfo } from "../site-index";

export interface BlockPart {
  readonly component: string;
  readonly title: string;
  /** How many of them stand side by side. */
  readonly count: number;
  readonly depth: number;
}

/** A list a source-code rule fills with Entries. */
export interface BlockList {
  readonly name: string;
  readonly rule: string;
  readonly mapping: { readonly providerId: string; readonly recordId: string };
}

export interface PageBlock {
  /** The rendered component the block is drawn as. */
  readonly nodeId: string;
  readonly component: string;
  readonly title: string;
  readonly icon: LineIconName;
  readonly note: string;
  /** A picture without content or words of its own. */
  readonly decoration: boolean;
  /** Labels of the Entry fields it shows. */
  readonly fields: readonly string[];
  readonly parts: readonly BlockPart[];
  readonly lists: readonly BlockList[];
}

export interface PageOutline {
  /** Blocks other pages show as well, above and below the page's own. */
  readonly header: readonly PageBlock[];
  readonly main: readonly PageBlock[];
  readonly footer: readonly PageBlock[];
  /** The composition that lays the page out, and the template around it. */
  readonly composition?: string;
  readonly template?: string;
}

export interface PageOutlineInput {
  readonly index: SiteIndex;
  readonly project: SiteProject;
  readonly manifest: ComponentPackManifest;
  readonly components?: ComponentPresentation;
}

/** A block, with the heading that stood in front of it. */
interface Section {
  readonly node: RenderedTarget;
  readonly heading?: RenderedTarget;
}

const CONTACT = /\b(?:cta|call to action|contact|inquiry|newsletter|sign-?up)\b/i;
const PICTURE = /\b(?:art|artwork|image|illustration|photo|picture)\b/i;
/** Props that hold an address or describe a picture rather than words a visitor reads. */
const UNREAD = /^(?:alt|anchor|id)$|(?:src|href|url)$/i;
const OPERATORS = { equals: "is", "not-equals": "is not", contains: "contains", exists: "is filled in" } as const;

/** What fills a list, in words. */
export function listRule(query: MappingCollectionQuery, type: TypeInfo | undefined, entryTitle: (value: unknown) => string): string {
  const field = (id: string) => type?.model.document.fields.find((candidate) => candidate.id === id);
  const label = (id: string) => field(id)?.label ?? id;
  const value = (id: string, wanted: Parameters<typeof plainText>[1]) => {
    const definition = field(id);
    return (definition && plainText(definition, wanted, entryTitle)) || (typeof wanted === "boolean" ? (wanted ? "on" : "off") : String(wanted));
  };
  return [
    query.publication === "published-only" ? "Published entries" : "Published and draft entries",
    ...query.conditions.map((row) => `${label(row.fieldId)} ${OPERATORS[row.operator]}${row.operator === "exists" ? "" : ` “${value(row.fieldId, row.value)}”`}`),
    ...query.sort.map((row) => `sorted by ${label(row.fieldId)}, ${row.direction === "asc" ? "ascending" : "descending"}`),
    ...(query.pins.length ? [`${query.pins.length} pinned first`] : []),
    `up to ${query.limit}`,
  ].join(" · ");
}

/** Outlines of one site's pages. Reading one looks at all of them, to tell what they share. */
export function createPageOutlines({ index, project, manifest, components = {} }: PageOutlineInput): (pathname: string) => PageOutline {
  const names = createPlaceNames(manifest, components);
  const definitions = new Map(manifest.components.map((component) => [component.id, component]));
  const compositionName = ({ providerId, recordId }: { providerId: string; recordId: string }) =>
    project.providers.compositions.find((provider) => provider.id === providerId)?.records.find((record) => record.id === recordId)?.document.name;
  const mappingOf = ({ providerId, recordId }: { providerId: string; recordId: string }) =>
    project.providers.mappings.find((provider) => provider.id === providerId)?.records.find((record) => record.id === recordId)?.document;

  /** What a component holds, with containers that only arrange replaced by their own contents. */
  const inside = (nodes: PageNodes, node: RenderedTarget | null): readonly RenderedTarget[] =>
    nodes.children(node).flatMap((child) => (names.transparent(child) ? inside(nodes, child) : [child]));
  /** The outermost components worth a block: a container alone on its level gives way to what it holds. */
  const outermost = (nodes: PageNodes, level: readonly RenderedTarget[]): readonly RenderedTarget[] => {
    const [only] = level;
    if (level.length !== 1 || names.label(only)) return level;
    const held = inside(nodes, only);
    return held.length ? outermost(nodes, held) : level;
  };
  const hasWords = (node: RenderedTarget) => definitions.get(node.componentId)?.fields.some(({ prop, schema }) => {
    const value = node.props[prop];
    return schema.type === "string" && !("enum" in schema) && !UNREAD.test(prop) && typeof value === "string" && value.trim() !== "";
  }) === true;
  const within = (nodes: PageNodes, node: RenderedTarget): RenderedTarget[] => [node, ...nodes.children(node).flatMap((child) => within(nodes, child))];
  const drawnAs = (nodes: PageNodes, node: RenderedTarget): string => JSON.stringify([node.componentId, node.props, nodes.children(node).map((child) => drawnAs(nodes, child))]);

  const levels = new Map(index.pages.map(({ pathname }) => {
    const nodes = index.nodes(pathname);
    return [pathname, outermost(nodes, inside(nodes, null)).map((node) => ({ node, drawn: drawnAs(nodes, node) }))] as const;
  }));
  const pagesWith = new Map<string, number>();
  for (const level of levels.values()) for (const drawn of new Set(level.map((block) => block.drawn))) pagesWith.set(drawn, (pagesWith.get(drawn) ?? 0) + 1);
  const drawnPages = [...levels.values()].filter((level) => level.length).length;

  const outline = (pathname: string): PageOutline => {
    const nodes = index.nodes(pathname);
    const shownBy = new Map<string, { entry: string; fieldId: string }[]>();
    for (const { entry, placement } of index.placementsOn(pathname)) for (const area of placement.areas) for (const { fieldId, nodeId } of area.fields) {
      shownBy.set(nodeId, [...shownBy.get(nodeId) ?? [], { entry, fieldId }]);
    }
    const groups = index.groups(pathname);

    const listsOf = (node: RenderedTarget): BlockList[] => project.collectionAttachments
      .filter((row) => row.composition.providerId === node.providerId && row.composition.recordId === node.recordId && row.target.nodeId === node.nodeId)
      .flatMap((row) => {
        const mapping = mappingOf(row.mapping);
        if (mapping?.mode.kind !== "collection") return [];
        const type = index.types.find((candidate) => candidate.providerId === mapping.contentModel.providerId && candidate.modelId === mapping.contentModel.recordId);
        const title = (value: unknown) => {
          const ref = value as { providerId?: string; modelId?: string; recordId?: string };
          return index.types.flatMap((candidate) => candidate.entries).map((key) => index.entry(key)!)
            .find((entry) => entry.ref.providerId === ref.providerId && entry.ref.modelId === ref.modelId && entry.ref.recordId === ref.recordId)?.title ?? "";
        };
        return [{ name: mapping.name, rule: listRule(mapping.mode.query, type, title), mapping: row.mapping }];
      });

    const partsOf = (level: readonly RenderedTarget[], depth = 0): BlockPart[] => {
      const rows: BlockPart[] = [];
      let last: { component: string; at: number } | undefined;
      for (const node of level) {
        if (last?.component === node.componentId) { rows[last.at] = { ...rows[last.at], count: rows[last.at].count + 1 }; continue; }
        last = { component: node.componentId, at: rows.length };
        rows.push({ component: node.componentId, title: names.title(node), count: 1, depth }, ...partsOf(inside(nodes, node), depth + 1));
      }
      return rows;
    };

    /** Its own words, the heading before or right inside it, or the one component it holds. */
    const titleOf = ({ node, heading }: Section, entryTitles: ReadonlySet<string>): string => {
      const usable = (text: string | undefined) => (text !== undefined && !entryTitles.has(text) ? text : undefined);
      const held = inside(nodes, node);
      const own = usable(heading && names.heading(heading)) ?? usable(names.label(node)) ?? usable(held[0] && names.heading(held[0]));
      if (own) return own;
      const plain = held.length === 1 && components[node.componentId]?.name === undefined && !hasWords(node) && listsOf(node).length === 0;
      return plain ? titleOf({ node: held[0] }, entryTitles) : names.title(node);
    };

    const block = (section: Section, shared: { icon?: LineIconName; note?: string } = {}): PageBlock => {
      const { node, heading } = section;
      const all = [...(heading ? [heading] : []), ...within(nodes, node)];
      const shown = all.flatMap((part) => shownBy.get(part.renderedNodeId) ?? []);
      const entries = new Set(shown.map((use) => use.entry));
      const here = groups.map((group) => ({ group, type: index.type(group.type)!, count: group.entries.filter((entry) => entries.has(entry)).length }))
        .filter((row) => row.count > 0)
        .sort((left, right) => Number(right.count > 1) - Number(left.count > 1) || Number(right.group.kind === "page-text") - Number(left.group.kind === "page-text"));
      const own = here.filter(({ group }) => group.kind !== "page-text" && !group.shared);
      const fields = here.flatMap(({ type }) => type.model.document.fields.filter((field) => shown.some((use) => use.fieldId === field.id && index.entry(use.entry)?.type === type.key)).map((field) => field.label));
      const picture = !here.length && !all.some(hasWords) && all.some((part) => PICTURE.test(names.title(part)));
      const contact = CONTACT.test(`${names.title(node)} ${node.componentId}`) || (!own.length && inside(nodes, node).some((part) => CONTACT.test(names.title(part))));
      const note = own.length ? own.map(({ type, count }) => (count > 1 ? `${type.name} · ${count} entries` : type.name)).join(" + ")
        : here.length ? here.map(({ group }, at) => (group.kind === "page-text" ? "Page text" : at ? "shared content" : "Shared content")).join(" + ")
          : picture ? "Decoration" : "Set in source code";
      const icon: LineIconName = contact ? "mail" : (own[0]?.count ?? 0) > 1 ? "list" : here.length ? "file-text" : picture ? "image" : "file-code-2";
      return {
        nodeId: node.renderedNodeId, component: node.componentId, title: titleOf(section, new Set([...entries].map((entry) => index.entry(entry)?.title ?? ""))), icon, note, decoration: picture, ...shared,
        fields: [...new Set(fields)], parts: partsOf([...(heading ? [heading] : []), ...inside(nodes, node)]), lists: all.flatMap(listsOf),
      };
    };

    const level = levels.get(pathname) ?? [];
    const common = ({ drawn }: { drawn: string }) => drawnPages > 1 && pagesWith.get(drawn)! >= drawnPages * .8;
    let start = 0, end = level.length;
    while (start < end && common(level[start])) start += 1;
    while (end > start && common(level[end - 1])) end -= 1;
    const sharedBlock = (icon: LineIconName) => ({ node, drawn }: (typeof level)[number]) => block({ node }, { icon, note: `Shared · ${pagesWith.get(drawn)} pages` });

    const sections: Section[] = [];
    const own = outermost(nodes, level.slice(start, end).map((row) => row.node));
    for (let at = 0; at < own.length; at += 1) {
      const next = own[at + 1];
      // A heading and the unnamed list after it are one section to an author.
      if (next && names.heading(own[at]) && !inside(nodes, own[at]).length && !names.label(next) && !names.heading(next)
        && !(shownBy.get(own[at].renderedNodeId) ?? []).some(({ entry }) => index.entry(entry)?.title === names.heading(own[at]))) { sections.push({ node: next, heading: own[at] }); at += 1; }
      else sections.push({ node: own[at] });
    }

    const route = index.route(pathname);
    const template = route?.composition.linkedSource && compositionName(route.composition.linkedSource.ref);
    const composition = route && compositionName(route.composition.local);
    return {
      header: level.slice(0, start).map(sharedBlock("panel-top")),
      main: sections.map((section) => block(section)),
      footer: level.slice(end).map(sharedBlock("panel-bottom")),
      ...(composition ? { composition } : {}), ...(template ? { template } : {}),
    };
  };
  const known = new Map<string, PageOutline>();
  return (pathname) => {
    const found = known.get(pathname) ?? outline(pathname);
    known.set(pathname, found);
    return found;
  };
}
