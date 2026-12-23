import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import { h, type Child } from "@takazudo/zfb/zudo-react";
import { renderToString } from "@takazudo/zfb/zudo-react/server";
import type { CompositionNode } from "../../src/composer/model/types";
import { DeliveryRuntime } from "../../src/features/delivery/runtime";
import type { SiteCompiledRouteComposition } from "../../src/site-project/compiler";
import type { HostDocumentRenderer, HostDocumentRenderInput } from "./types";

export interface PackDocumentOptions {
  /** The host's own trusted component pack: the same one its static site renders. */
  pack: TrustedComponentPack;
  /** Root-relative stylesheet URLs, normally the host's `styles` entry (`/styles/base.css`). */
  stylesheets?: readonly string[];
  /** Site name appended to each route's title; defaults to the captured project's name. */
  siteName?: string;
  lang?: string;
}

const MARK = "data-zc-pack-target";
const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");

/**
 * Move each preview mark onto the first element its node rendered. A node
 * whose output starts with a child's mark leaves the element to that child,
 * so a transparent wrapper never steals its child's target. No element is added.
 */
function applyTargetMarks(html: string): string {
  return html
    .replace(new RegExp(`((?:<template ${MARK}="[^"]*"></template>)+)(\\s*)<([a-zA-Z][\\w-]*)`, "g"), (_match, marks: string, space: string, tag: string) => {
      const ids = [...marks.matchAll(new RegExp(`${MARK}="([^"]*)"`, "g"))];
      return `${space}<${tag} data-composer-target="${ids.at(-1)![1]}"`;
    })
    .replace(new RegExp(`<template ${MARK}="[^"]*"></template>`, "g"), "");
}

/**
 * `hostRoute` namespaces a linked template's node IDs ("host-source-…") and its
 * outlet target, but not the template's own publication record. Follow that
 * one exact rename so delivery still verifies the outlet against the template.
 */
function hostComposition(composition: SiteCompiledRouteComposition): SiteCompiledRouteComposition {
  const linked = composition.linkedSource;
  const publication = linked?.document.publication;
  if (!linked || publication?.kind !== "global-template" || linked.outlet.target.parentId !== `host-source-${publication.outlet.target.parentId}`) return composition;
  const copy = structuredClone(composition);
  const outlet = (copy.linkedSource!.document.publication as typeof publication).outlet;
  outlet.target = { ...outlet.target, parentId: linked.outlet.target.parentId };
  return copy;
}

/**
 * A complete server-rendered document for one compiled route, rendered with the
 * host's pack exactly like the static site's delivery runtime. Preview output
 * marks every target's real root element; visitor output carries no marks.
 */
export function renderPackDocument(options: PackDocumentOptions, input: HostDocumentRenderInput): string {
  const preview = input.purpose !== "visitor";
  const targets = new Set(input.targets.map(target => target.renderedNodeId));
  const decorateNode = preview ? (rendered: Child, node: CompositionNode): Child => targets.has(node.id) ? [h("template", { [MARK]: node.id }), rendered] : rendered : undefined;
  const body = renderToString(h(DeliveryRuntime, { composition: hostComposition(input.route.composition), pack: options.pack, basePath: "/", ...(decorateNode ? { decorateNode } : {}) }));
  const siteName = options.siteName ?? input.project?.name;
  const title = siteName ? `${input.route.displayTitle} — ${siteName}` : input.route.displayTitle;
  const links = (options.stylesheets ?? []).map(href => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join("");
  return `<!doctype html>\n<html lang="${escapeHtml(options.lang ?? "en")}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>${links}</head><body>${preview ? applyTargetMarks(body) : body}</body></html>`;
}

/** The whole `hostDocument` module for a pack-rendered host: `export const { renderDocument } = createPackDocumentRenderer(...)`. */
export function createPackDocumentRenderer(options: PackDocumentOptions): HostDocumentRenderer {
  return { renderDocument: input => renderPackDocument(options, input) };
}
