import { formatIntent } from "../../app/route-intents";
import type { SitemapDocument, SitemapNode } from "../../sitemapper/model/types";
import { authoredPath } from "../../sitemapper/routes/expand";

export interface PageChoice {
  sitemapId: string;
  pageId: string;
  name: string;
  sourceLabel: string;
  sourceUrl: string;
}

export function pageChoices(providerId: string, sitemapId: string, document: SitemapDocument): PageChoice[] {
  const choices: PageChoice[] = [];
  function visit(node: SitemapNode, parents: string[], dynamicParent: boolean) {
    const { source, id: pageId } = node;
    const fragments = [...parents, node.slug ?? ""];
    const dynamic = dynamicParent || (source.kind === "mapping" && source.route.kind === "entry-field");
    // This picker selects authored nodes. Never present one entry's path as a whole route family.
    const path = dynamic ? "Dynamic routes" : authoredPath(fragments);
    const sourceLink = source.kind === "composition"
      ? { sourceLabel: "Edit composition", sourceUrl: formatIntent({ route: "composer", providerId: source.ref.providerId, compositionId: source.ref.recordId }) }
      : source.kind === "mapping"
        ? { sourceLabel: "Open mapping", sourceUrl: formatIntent({ route: "mapping", providerId: source.ref.providerId, mappingId: source.ref.recordId }) }
        : { sourceLabel: "Assign source", sourceUrl: formatIntent({ route: "sitemapper", providerId, sitemapId, pageId }) };
    choices.push({ sitemapId, pageId, name: `${node.title || pageId} · ${path} · ${document.name}`, ...sourceLink });
    for (const child of node.children) visit(child, fragments, dynamic);
  }
  for (const node of document.root) visit(node, [], false);
  return choices;
}
