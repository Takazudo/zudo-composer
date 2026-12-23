import type { Child, ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { Rebuild } from "../../../components/rebuild";
import { MarkdownView } from "./markdown-view";
import type { MarkColor, MarkState } from "./marks";
import { EntryIcon, FileIcon, LockIcon } from "../../../components/icons";
import { Button } from "../../../components/ui";
import type { StructureChangeOp } from "./change-set";
import type { SourcePageDetails } from "./page-details";
import { MAP_NODE_ICONS } from "./source-map";

const KIND_LABELS: Record<SourcePageDetails["kind"], string> = {
  home: "Home page", branch: "Section", page: "Page", collection: "Collection", unassigned: "Unassigned page",
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "None", "2 child pages", or "2 child pages · 5 in total" once grandchildren exist. */
export function pagesBelow(children: number, descendants: number): string {
  if (!children) return "None";
  const own = plural(children, "child page", "child pages");
  return descendants > children ? `${own} · ${descendants} in total` : own;
}

export interface PageDetailsPanelProps {
  details: SourcePageDetails;
  onOpenPage: () => void;
  onDraft: (op: StructureChangeOp) => void;
  marks?: ReadonlySignal<MarkState>;
  onToggleMark?: (color: MarkColor) => void;
}

/** Read-only facts about one page, with the ways to draft a structure change for it. */
export function PageDetailsPanel({ details, onOpenPage, onDraft, marks, onToggleMark }: PageDetailsPanelProps): Child {
  const Icon = MAP_NODE_ICONS[details.kind];
  return <aside class="cms-source-details" aria-label="Page details">
    <header class="cms-source-details__header">
      <span class="cms-source-details__kind"><Icon size="sm" />{KIND_LABELS[details.kind]}</span>
      <h3>{details.title}</h3>
      <code>{details.route}</code>
    </header>
    <dl class="cms-source-details__facts">
      <dt>Template</dt>
      <dd>{details.template.href ? <a href={details.template.href}>{details.template.label}</a> : details.template.label}
        {details.template.detail ? <small>{details.template.detail}</small> : null}</dd>
      <dt>Source</dt>
      <dd><code>{details.source}</code></dd>
      {details.parent ? <><dt>Parent</dt><dd><a href={details.parent.href}>{details.parent.label}</a>{details.parent.detail ? <small>{details.parent.detail}</small> : null}</dd></> : null}
      <dt>Pages below</dt>
      <dd>{pagesBelow(details.childPages, details.descendantPages)}</dd>
      {details.properties.map((property) => <><dt>{property.label}</dt><dd>{property.value}</dd></>)}
    </dl>
    <section aria-label="Bound content" class="cms-source-details__section">
      <h4>Bound content</h4>
      {details.content.length ? <ul>{details.content.map((link) => <li>
        <EntryIcon size="xs" />{link.href ? <a href={link.href}>{link.label}</a> : link.label}{link.detail ? <small>{link.detail}</small> : null}
      </li>)}</ul> : <p class="cms-source-details__empty">No Content entry is bound to this page.</p>}
    </section>
    <section aria-label="Assets" class="cms-source-details__section">
      <h4>Assets</h4>
      {details.assets.length ? <ul>{details.assets.map((asset) => <li>
        <FileIcon size="xs" /><a href={asset.href}>{asset.assetId}</a><small>{asset.providerId}</small>
      </li>)}</ul> : <p class="cms-source-details__empty">The bound content uses no assets.</p>}
    </section>
    {marks && onToggleMark ? <section aria-label="Marks" class="cms-source-details__section">
      <h4>Marks</h4>
      <div class="cms-source-details__marks" role="group" aria-label="Marks on this page">
        <Rebuild value={marks}>{(state) => state.legend.map((mark) => {
          const on = (state.pages[details.id] ?? []).includes(mark.color);
          return <button type="button" class="cms-source-mark-chip" data-color={mark.color} aria-pressed={String(on)}
            on:click={() => onToggleMark(mark.color)}><span class="cms-source-mark-dot" data-color={mark.color} />{mark.label}</button>;
        })}</Rebuild>
      </div>
      <p class="cms-source-details__empty">Marks stay in this browser and go to an agent as context.</p>
    </section> : null}
    {details.notes ? <section aria-label="Notes" class="cms-source-details__section"><h4>Notes</h4><MarkdownView text={details.notes} /></section> : null}
    <div class="cms-source-details__actions">
      <Button size="sm" variant="primary" on:click={onOpenPage}>Open page</Button>
    </div>
    <section aria-label="Draft a structure change" class="cms-source-details__section cms-source-details__drafts">
      <h4><LockIcon size="xs" /> Draft a structure change</h4>
      <p class="cms-source-details__empty">Structure lives in source code. Drafts are copied for an agent to apply.</p>
      <div class="cms-source-details__draft-buttons">
        <Button size="sm" on:click={() => onDraft("add-page")}>Add child page…</Button>
        {details.kind === "home" ? null : <Button size="sm" on:click={() => onDraft("rename-page")}>Rename…</Button>}
        {details.kind === "home" ? null : <Button size="sm" on:click={() => onDraft("move-page")}>Move…</Button>}
        <Button size="sm" on:click={() => onDraft("note")}>Add note…</Button>
      </div>
    </section>
  </aside>;
}
