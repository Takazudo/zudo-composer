import { computed, getScope, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { CopyIcon, TrashIcon } from "../../../components/icons";
import { Dialog } from "../../../components/overlay";
import { derive } from "../../../components/reactive";
import { Rebuild } from "../../../components/rebuild";
import { Banner, Button, Field, Input, Select, Textarea } from "../../../components/ui";
import type { SitemapDocument, SitemapNode } from "../../../sitemapper/model/types";
import { describeChange, validateChange, type StructureChange, type StructureChangeOp } from "./change-set";
import { findPage } from "./structure-tools";
import { MarkdownView } from "./markdown-view";

const TITLES: Record<StructureChangeOp, string> = {
  "add-page": "Draft a child page", "rename-page": "Draft a rename", "move-page": "Draft a move", note: "Draft a note",
};

function pageOptions(document: SitemapDocument): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const visit = (page: SitemapNode, depth: number) => {
    out.push({ id: page.id, label: `${"\u00a0\u00a0".repeat(depth)}${page.title}` });
    page.children.forEach((child) => visit(child, depth + 1));
  };
  document.root.forEach((page) => visit(page, 0));
  return out;
}

export interface DraftChangeDialogProps {
  op: StructureChangeOp;
  document: SitemapDocument;
  pageId: string;
  onSubmit: (change: StructureChange) => void;
  onClose: () => void;
}

/** One form per change kind; nothing is written to the sitemap. */
export function DraftChangeDialog({ op, document, pageId, onSubmit, onClose }: DraftChangeDialogProps): Child {
  const page = findPage(document, pageId);
  const title = signal(op === "rename-page" ? page?.title ?? "" : "");
  const slug = signal(op === "rename-page" ? page?.slug ?? "" : "");
  const text = signal("");
  const parent = signal(op === "move-page" ? document.root[0]?.id ?? "" : pageId);
  const error = signal<string | null>(null);
  const build = (): StructureChange => {
    switch (op) {
      case "add-page": return { op, parentId: parent.value, title: title.value.trim(), ...(slug.value ? { slug: slug.value.trim() } : {}), ...(text.value.trim() ? { note: text.value.trim() } : {}) };
      case "rename-page": {
        const change: StructureChange = { op, pageId };
        if (title.value.trim() !== page?.title) change.title = title.value.trim();
        if (slug.value.trim() !== (page?.slug ?? "")) change.slug = slug.value.trim();
        return change;
      }
      case "move-page": return { op, pageId, parentId: parent.value };
      case "note": return { op, pageId, text: text.value.trim() };
    }
  };
  const submit = () => {
    const change = build();
    const problem = validateChange(document, change);
    if (problem) { error.value = problem; return; }
    onSubmit(change);
  };
  const options = pageOptions(document);
  return <Dialog open title={TITLES[op]} onClose={onClose} dismissOnBackdrop={false} footer={<>
    <Button on:click={onClose}>Cancel</Button>
    <Button variant="primary" on:click={submit}>Add to changes</Button>
  </>}>
    <p class="cms-source-changes__lead">{op === "add-page" ? "New page" : "Page"}: <strong>{op === "add-page" ? "" : page?.title ?? pageId}</strong></p>
    <Rebuild value={error}>{(message) => message ? <Banner tone="err">{message}</Banner> : null}</Rebuild>
    <div class="cms-source-changes__form">
      {op === "add-page" || op === "move-page" ? <Field label={op === "add-page" ? "Parent page" : "New parent page"}>
        {(control) => <Select field={control} modelValue={parent}>{options.map((option) => <option value={option.id}>{option.label}</option>)}</Select>}
      </Field> : null}
      {op === "add-page" || op === "rename-page" ? <Field label="Title">{(control) => <Input field={control} modelValue={title} autocomplete="off" />}</Field> : null}
      {op === "add-page" || op === "rename-page" ? <Field label="Slug" kind="Slug" help="Lowercase letters, numbers and hyphens.">{(control) => <Input field={control} modelValue={slug} autocomplete="off" />}</Field> : null}
      {op === "add-page" || op === "note" ? <Field label={op === "note" ? "Note" : "Note for the agent"} kind="Markdown">{(control) => <Textarea field={control} modelValue={text} rows={4} />}</Field> : null}
      {op === "add-page" || op === "note" ? <Rebuild value={text}>{(value) => value.trim() ? <section class="cms-source-changes__preview" aria-label="Note preview">
        <MarkdownView text={value} />
      </section> : null}</Rebuild> : null}
    </div>
  </Dialog>;
}

export interface ChangesDialogProps {
  document: ReadonlySignal<SitemapDocument | null>;
  changes: ReadonlySignal<readonly StructureChange[]>;
  /** The instructions and JSON an agent receives. */
  exportText: ReadonlySignal<string>;
  onRemove: (index: number) => void;
  onClear: () => void;
  onClose: () => void;
  /** Copies as soon as the dialog opens, for the palette's copy action. */
  copyOnOpen?: boolean;
}

/** The drafted changes and the text copied for an agent. */
export function ChangesDialog({ document, changes, exportText, onRemove, onClear, onClose, copyOnOpen = false }: ChangesDialogProps): Child {
  const status = signal("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exportText.value);
      status.value = "Copied. Paste it to the agent that maintains this site's source.";
    } catch {
      status.value = "Copy was blocked. Select the text below and copy it.";
    }
  };
  if (copyOnOpen) getScope().onActivate(() => { if (changes.value.length) void copy(); });
  return <Dialog open size="wide" title="Changes for an agent" onClose={onClose} footer={<>
    <Button disabled={computed(() => !changes.value.length)} on:click={onClear}>Clear all</Button>
    <Button variant="primary" disabled={computed(() => !changes.value.length)} on:click={() => { void copy(); }}><CopyIcon size="sm" />Copy changes for an agent</Button>
  </>}>
    <p class="cms-source-changes__lead">The structure is owned by source code. These drafts change nothing here; copy them for an agent to apply to the source.</p>
    <Rebuild value={derive(() => [changes.value, document.value] as const, (list, current) => ({ list, current }))}>{({ list, current }) => {
      if (!list.length || !current) return <p class="cms-source-details__empty">No drafted changes yet. Select a page and choose a draft action.</p>;
      return <ol class="cms-source-changes__list" aria-label="Drafted changes">{list.map((change, index) => <li>
        <span>{describeChange(current, change)}</span>
        <Button size="xs" variant="ghost" iconOnly aria-label={`Remove change ${index + 1}`} on:click={() => onRemove(index)}><TrashIcon size="xs" /></Button>
      </li>)}</ol>;
    }}</Rebuild>
    <p role="status" class="cms-source-changes__status">{status}</p>
    <Rebuild value={exportText}>{(value) => changes.value.length ? <Textarea aria-label="Text for the agent" readonly rows={10} class="cms-source-changes__export" modelValue={signal(value)} /> : null}</Rebuild>
  </Dialog>;
}
