// A page as the blocks a visitor would name: what every page shares, then the
// page's own sections, each with the content it shows and the components it is
// made of. Containers that only arrange other components never get a block.

import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import type { LineIconName } from "../../../components/icons/line-icon";
import type { SiteProject } from "../../../site-project/model/types";
import type { RenderedTarget } from "../../../site-project/rendered/targets";
import { createPlaceNames, type ComponentPresentation, type PageNodes } from "../place-names";
import { ruleSentence } from "../rules/rule-words";
import type { SiteIndex } from "../site-index";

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
  /** Unique on its page. */
  readonly key: string;
  /** The rendered component the block is drawn as, or that shows its text. */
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

/** Where a rule's Entries show: a block, or a part without one because each of its texts has a block of its own. */
export interface RuleSpot {
  readonly mapping: BlockList["mapping"];
  readonly title: string;
  /** Missing where only the page as a whole can be pointed at. */
  readonly nodeId?: string;
}

export interface PageOutline {
  /** Blocks other pages show as well, above and below the page's own. */
  readonly header: readonly PageBlock[];
  readonly main: readonly PageBlock[];
  readonly footer: readonly PageBlock[];
  /** Every rule that fills a part of the page, once for each block that lists it. */
  readonly rules: readonly RuleSpot[];
  /** The composition that lays the page out and the template around it; empty when that only repeats the page's title. */
  readonly layout: string;
}

export interface PageOutlineInput {
  readonly index: SiteIndex;
  readonly project: SiteProject;
  readonly manifest: ComponentPackManifest;
  readonly components?: ComponentPresentation;
}

/** One field of an Entry shown on the page. */
interface Use {
  readonly entry: string;
  readonly fieldId: string;
}

/** What becomes one block. */
interface Section {
  readonly node: RenderedTarget;
  /** The heading that stood in front of it. */
  readonly heading?: RenderedTarget;
  /** Others like it beside it, which the block stands for as well. */
  readonly alike?: readonly RenderedTarget[];
  /** It is one of a list that has a block of its own. */
  readonly listed?: boolean;
  /** What each of the like ones holds has a block of its own. */
  readonly apart?: boolean;
  /** All it is made of, apart from what stands for itself. */
  readonly nodes: readonly RenderedTarget[];
}

const CONTACT = /\b(?:cta|call to action|contact|inquiry|newsletter|sign-?up)\b/i;
const PICTURE = /\b(?:art|artwork|image|illustration|photo|picture)\b/i;
/** What a component is, in the pack's own words as well as the host's. */
const said = (names: { title(node: RenderedTarget): string }, node: RenderedTarget) => `${names.title(node)} ${node.componentId}`;
const sameRecord = (a: BlockList["mapping"], b: BlockList["mapping"]) => a.providerId === b.providerId && a.recordId === b.recordId;
const ensure = <K, V>(map: Map<K, V>, key: K, empty: V): V => map.get(key) ?? (map.set(key, empty), empty);
/** Props that hold an address or describe a picture rather than words a visitor reads. */
const UNREAD = /^(?:alt|anchor|id)$|(?:src|href|url)$/i;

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
  const drawnAs = (nodes: PageNodes, node: RenderedTarget): string => `${JSON.stringify([node.componentId, node.props])}(${nodes.children(node).map((child) => drawnAs(nodes, child)).join()})`;

  const levels = new Map(index.pages.map(({ pathname }) => {
    const nodes = index.nodes(pathname);
    return [pathname, outermost(nodes, inside(nodes, null)).map((node) => ({ node, drawn: drawnAs(nodes, node) }))] as const;
  }));
  const pagesWith = new Map<string, number>();
  for (const level of levels.values()) for (const drawn of new Set(level.map((block) => block.drawn))) pagesWith.set(drawn, (pagesWith.get(drawn) ?? 0) + 1);
  const drawnPages = [...levels.values()].filter((level) => level.length).length;

  const outline = (pathname: string): PageOutline => {
    const nodes = index.nodes(pathname);
    /** What each component shows, apart from the texts whose spot the host named by itself. */
    const shownBy = new Map<string, Use[]>();
    const detailsBy = new Map<string, Map<string, Use[]>>();
    for (const { entry, placement } of index.placementsOn(pathname)) for (const area of placement.areas) for (const { fieldId, nodeId } of area.fields) {
      const node = nodes.node(nodeId);
      const named = node && Object.values(names.propPlaces(node)).includes(placement.label);
      ensure(named ? ensure(detailsBy, nodeId, new Map()) : shownBy, named ? placement.label : nodeId, []).push({ entry, fieldId });
    }
    const usesOf = (all: readonly RenderedTarget[]): readonly Use[] => all.flatMap((node) => shownBy.get(node.renderedNodeId) ?? []);
    const detailsOf = (all: readonly RenderedTarget[]) => all.flatMap((node) => [...detailsBy.get(node.renderedNodeId) ?? []].map(([title, uses]) => ({ node, title, uses })));

    const groups = index.groups(pathname);
    /** How many Entries of each of the page's groups are among `shown`. Links to more pages like this one belong to its own type. */
    const countByGroup = (shown: ReadonlySet<string>) => {
      const rows = groups.map(({ kind, shared, type }) => ({ kind, shared, type: index.type(type)!, count: 0 }));
      for (const entry of shown) {
        const at = groups.findIndex((group) => group.entries.includes(entry));
        const type = index.type(index.entry(entry)?.type ?? "");
        const row = rows[at] ?? rows.find((candidate) => candidate.type === type && candidate.kind === "list" && !candidate.shared);
        if (row) row.count += 1; else if (type) rows.push({ kind: "list", shared: false, type, count: 1 });
      }
      return rows.filter(({ count }) => count > 0);
    };
    const contentOf = (shown: readonly Use[]) => {
      const rows = countByGroup(new Set(shown.map(({ entry }) => entry))).sort((left, right) => Number(right.count > 1) - Number(left.count > 1) || Number(right.kind === "page-text") - Number(left.kind === "page-text"));
      const own = rows.filter(({ kind, shared }) => kind !== "page-text" && !shared);
      const listed = own.filter(({ count }) => count > 1);
      const fields = rows.flatMap(({ type }) => type.model.document.fields.filter((field) => shown.some((use) => use.fieldId === field.id && index.entry(use.entry)?.type === type.key)).map((field) => field.label));
      const note = listed.length ? listed.map(({ type, count }) => `${type.name} · ${count} entries`).join(" + ")
        : own.length ? own.map(({ type }) => type.name).join(" + ")
          : rows.length > 1 ? rows.map(({ kind }, at) => (kind === "page-text" ? "Page text" : at ? "shared content" : "Shared content")).join(" + ")
            : rows[0]?.type.name;
      return { rows, own, listed, note, fields: [...new Set(fields)] };
    };

    type Attachment = SiteProject["collectionAttachments"][number];
    const fills = ({ composition, target }: Attachment, node: RenderedTarget) =>
      composition.providerId === node.providerId && composition.recordId === node.recordId && target.nodeId === node.nodeId;
    /** It never shows more than one Entry, such as the words that several pages share. */
    const bringsOne = ({ mapping: ref }: Attachment) => {
      const mode = mappingOf(ref)?.mode;
      return mode?.kind === "collection" && mode.query.limit === 1;
    };
    const listOf = ({ mapping: ref }: Attachment): BlockList[] => {
      const mapping = mappingOf(ref);
      if (mapping?.mode.kind !== "collection") return [];
      const type = index.types.find((candidate) => candidate.providerId === mapping.contentModel.providerId && candidate.modelId === mapping.contentModel.recordId);
      const title = (value: unknown) => {
        const entry = value as { providerId?: string; modelId?: string; recordId?: string };
        return index.types.flatMap((candidate) => candidate.entries).map((key) => index.entry(key)!)
          .find((candidate) => candidate.ref.providerId === entry.providerId && candidate.ref.modelId === entry.modelId && candidate.ref.recordId === entry.recordId)?.title ?? "";
      };
      return [{ name: mapping.name, rule: ruleSentence(mapping.mode.query, type, title), mapping: ref }];
    };
    /** The rules that bring what a block shows, and those that bring the block's own components. */
    const listsOf = (own: readonly RenderedTarget[], within: ReadonlySet<RenderedTarget>, { listed, apart }: Pick<Section, "listed" | "apart">): readonly BlockList[] => {
      const inHolder = (row: Attachment) => !listed && own.some((node) => {
        const holder = nodes.parent(node);
        return holder !== undefined && row.target.slotId === node.slotId && fills(row, holder) && !within.has(holder) && placeOf(node) !== undefined;
      });
      const inBlock = (row: Attachment) => !apart && [...within].some((part) => fills(row, part) && nodes.children(part).every((child) => child.slotId !== row.target.slotId || within.has(child)));
      const rows = new Map(project.collectionAttachments.filter((row) => inHolder(row) || inBlock(row)).map((row) => [`${row.mapping.providerId}/${row.mapping.recordId}`, row]));
      return [...rows.values()].flatMap(listOf);
    };

    const partsOf = (level: readonly RenderedTarget[], within: ReadonlySet<RenderedTarget>, depth = 0): BlockPart[] => {
      const rows: BlockPart[] = [];
      let last: { component: string; at: number } | undefined;
      for (const node of level) {
        if (!within.has(node)) continue;
        if (last?.component === node.componentId) { rows[last.at] = { ...rows[last.at], count: rows[last.at].count + 1 }; continue; }
        last = { component: node.componentId, at: rows.length };
        rows.push({ component: node.componentId, title: names.title(node), count: 1, depth }, ...partsOf(inside(nodes, node), within, depth + 1));
      }
      return rows;
    };

    const entryTitles = (all: readonly RenderedTarget[]) => new Set(usesOf(all).map(({ entry }) => index.entry(entry)?.title));
    /** The spot the host named, with the words that tell it from others like it. */
    const placeOf = (node: RenderedTarget): string | undefined => {
      const text = names.label(node);
      return names.place(nodes, node) && names.own(nodes, node, entryTitles([node]).has(text) ? text : undefined);
    };

    /** Its own words, the heading before or right inside it, or the one component it holds. */
    const titleOf = (node: RenderedTarget, { heading, alike = [], nodes: all }: Omit<Section, "node">, holdsList: boolean): string => {
      const titles = entryTitles(all);
      const usable = (text: string | undefined) => (text !== undefined && (holdsList || !titles.has(text)) ? text : undefined);
      const text = usable(names.label(node));
      const place = placeOf(node);
      // What is in a list goes by the words above it, as the questions of a category do.
      if (place) return holdsList && text && !alike.length ? text : place;
      const held = inside(nodes, node);
      const own = usable(heading && names.heading(heading)) ?? text ?? usable(held[0] && names.heading(held[0]));
      if (own) return own;
      const plain = held.length === 1 && components[node.componentId]?.name === undefined && !hasWords(node) && !project.collectionAttachments.some((row) => fills(row, node) && !bringsOne(row));
      return plain ? titleOf(held[0], { nodes: all }, holdsList) : names.title(node);
    };

    const holderOf = (node: RenderedTarget): RenderedTarget | undefined => {
      const parent = nodes.parent(node);
      return parent && names.transparent(parent) ? holderOf(parent) : parent;
    };
    /** The spots in a section that the host named, each standing for itself, and what is left of the section. */
    const split = ({ node: root, heading, listed }: Omit<Section, "nodes">): readonly Section[] => {
      const places: { readonly node: RenderedTarget; readonly alike: RenderedTarget[]; readonly nodes: RenderedTarget[] }[] = [];
      const visit = (node: RenderedTarget, into: RenderedTarget[]): void => {
        const name = node === root ? undefined : placeOf(node);
        const known = name === undefined ? undefined : places.find((place) => placeOf(place.node) === name && holderOf(place.node) === holderOf(node));
        const own = name === undefined ? into : known?.nodes ?? [];
        if (known) known.alike.push(node); else if (name !== undefined) places.push({ node, alike: [], nodes: own });
        own.push(node);
        for (const child of nodes.children(node)) visit(child, own);
      };
      const rest = heading ? [heading] : [];
      visit(root, rest);
      return [{ node: root, ...(heading ? { heading } : {}), ...(listed ? { listed } : {}), nodes: rest }, ...places];
    };

    const block = ({ node, heading, alike = [], listed, apart, nodes: all }: Section, content = contentOf(usesOf(all)), shared: { icon?: LineIconName; note?: string } = {}): PageBlock => {
      const { rows, own, fields } = content;
      const within = new Set(all);
      const picture = !rows.length && !all.some(hasWords) && all.some((part) => PICTURE.test(said(names, part)));
      const contact = CONTACT.test(said(names, node)) || (!own.length && inside(nodes, node).some((part) => within.has(part) && CONTACT.test(said(names, part))));
      const holdsList = (own[0]?.count ?? 0) > 1;
      return {
        key: alike.length ? `${node.renderedNodeId} list` : node.renderedNodeId, nodeId: node.renderedNodeId, component: node.componentId, title: titleOf(node, { heading, alike, nodes: all }, holdsList),
        icon: contact ? "mail" : holdsList ? "list" : rows.length ? "file-text" : picture ? "image" : "file-code-2", note: content.note ?? (picture ? "Decoration" : "Set in source code"), decoration: picture, fields,
        parts: partsOf([...(heading ? [heading] : []), ...(alike.length ? [node, ...alike] : inside(nodes, node))], within), lists: listsOf([node, ...alike], within, { listed, apart }), ...shared,
      };
    };
    const detail = ({ node, title, uses }: ReturnType<typeof detailsOf>[number]): PageBlock => {
      const { listed, note = "", fields } = contentOf(uses);
      return { key: `${node.renderedNodeId} ${title}`, nodeId: node.renderedNodeId, component: node.componentId, title, icon: listed.length ? "list" : "file-text", note, decoration: false, fields, parts: [{ component: node.componentId, title: names.title(node), count: 1, depth: 0 }], lists: [] };
    };

    const level = levels.get(pathname) ?? [];
    const common = ({ drawn }: { drawn: string }) => drawnPages > 1 && pagesWith.get(drawn)! >= drawnPages * .8;
    let start = 0, end = level.length;
    while (start < end && common(level[start])) start += 1;
    while (end > start && common(level[end - 1])) end -= 1;
    const sharedBlock = (icon: LineIconName) => ({ node, drawn }: (typeof level)[number]) => {
      const all = within(nodes, node);
      return block({ node, nodes: all }, contentOf([...usesOf(all), ...detailsOf(all).flatMap(({ uses }) => uses)]), { icon, note: `Shared · ${pagesWith.get(drawn)} pages` });
    };

    const sections: Omit<Section, "nodes">[] = [];
    const own = outermost(nodes, level.slice(start, end).map((row) => row.node));
    /** The like spots from here on that each hold a list of their own, such as the categories of the questions. */
    const listsFrom = (first: number): readonly RenderedTarget[] => {
      const place = names.place(nodes, own[first]);
      const until = own.findIndex((node, at) => at >= first && (place === undefined || names.label(node) === undefined || names.place(nodes, node) !== place || !contentOf(usesOf(within(nodes, node))).listed.length));
      return own.slice(first, until === -1 ? own.length : until);
    };
    for (let at = 0; at < own.length; at += 1) {
      const lists = listsFrom(at), next = own[at + 1];
      if (lists.length > 1 && contentOf(usesOf(lists)).listed.length > 0) {
        sections.push({ node: own[at], alike: lists.slice(1), apart: true }, ...lists.map((node) => ({ node, listed: true })));
        at += lists.length - 1;
      } else if (next && names.heading(own[at]) && !inside(nodes, own[at]).length && !names.label(next) && !names.heading(next) && !entryTitles([own[at]]).has(names.heading(own[at]))) {
        // A heading and the unnamed list after it are one section to an author.
        sections.push({ node: next, heading: own[at] });
        at += 1;
      } else sections.push({ node: own[at] });
    }

    // Each spot comes where the page has it. Words that only stand above it or beside it follow after all of them.
    const spots: PageBlock[] = [], words: PageBlock[] = [];
    for (const section of sections) {
      if (section.alike) { spots.push(block({ ...section, nodes: [section.node, ...section.alike] })); continue; }
      const all = split(section).map((part) => ({ part, content: contentOf(usesOf(part.nodes)), details: detailsOf(part.nodes) }));
      // Where every text has a name of its own, the names say it all.
      const parts = all.filter(({ part, content, details }) => content.rows.length > 0 || (!details.length && (all.length === 1 || part.node !== section.node)));
      const isSaid = ({ node }: Section, { rows }: ReturnType<typeof contentOf>) => names.place(nodes, node) !== undefined && names.label(node) !== undefined && rows.every(({ count }) => count === 1);
      const main = parts.some(({ part, content }) => content.own.length > 0 && !isSaid(part, content));
      for (const row of all) {
        const { part, content, details } = row;
        const beside = isSaid(part, content) || (names.accompanies(part.node) && !content.listed.length) || (main && !content.own.length);
        if (parts.includes(row)) (parts.length > 1 && beside ? words : spots).push(block(part, content));
        words.push(...details.map(detail));
      }
    }
    const closing = spots.at(-1)?.icon === "mail" ? spots.splice(-1) : [];

    const route = index.route(pathname);
    const template = route?.composition.linkedSource && compositionName(route.composition.linkedSource.ref);
    const composition = route && compositionName(route.composition.local);
    const named = !template && composition === index.page(pathname)?.title;
    const header = level.slice(0, start).map(sharedBlock("panel-top"));
    const main = [...spots, ...words, ...closing];
    const footer = level.slice(end).map(sharedBlock("panel-bottom"));
    const blocks = [...header, ...main, ...footer];
    const blockAt = (node: RenderedTarget) => blocks.find(({ nodeId }) => nodeId === node.renderedNodeId);
    const listed = blocks.flatMap(({ lists, title, nodeId }) => lists.map(({ mapping }): RuleSpot => ({ mapping, title, nodeId })));
    /** The block of a part or of the one thing in it, else the part itself. */
    const spotOf = (part: RenderedTarget): Omit<RuleSpot, "mapping"> => {
      const own = blockAt(part);
      const held = inside(nodes, part);
      return !own && held.length === 1 ? spotOf(held[0]) : { title: own?.title ?? names.title(part), nodeId: part.renderedNodeId };
    };
    /** The block around a part that has nothing in it now, else the page. */
    const spotAround = (part: RenderedTarget | undefined): Omit<RuleSpot, "mapping"> => {
      if (!part) return { title: index.page(pathname)!.title };
      const own = blockAt(part);
      return own ? { title: own.title, nodeId: own.nodeId } : spotAround(nodes.parent(part));
    };
    const unlisted = project.collectionAttachments.flatMap((row): RuleSpot[] => {
      if (listed.some(({ mapping }) => sameRecord(mapping, row.mapping))) return [];
      const holder = nodes.all.find((node) => fills(row, node));
      if (!holder) return [];
      const filled = nodes.children(holder).find(({ slotId }) => slotId === row.target.slotId);
      return [{ mapping: row.mapping, ...(filled ? spotOf(filled) : spotAround(holder)) }];
    });
    return { header, main, footer, rules: [...listed, ...unlisted], layout: named ? "" : [composition, template].filter(Boolean).join(" in ") };
  };
  const known = new Map<string, PageOutline>();
  return (pathname) => {
    const found = known.get(pathname) ?? outline(pathname);
    known.set(pathname, found);
    return found;
  };
}
