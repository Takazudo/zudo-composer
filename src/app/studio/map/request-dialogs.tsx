import { computed, For, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { Dialog } from "../../../components/overlay";
import { Rebuild } from "../../../components/rebuild";
import { Button, Field, Input, Select, Textarea } from "../../../components/ui";
import type { SitemapDocument, SitemapNode } from "../../../sitemapper/model/types";
import { IconButton } from "../../frame/controls";
import { parseEntryKey } from "../entry-refs";
import { readablePath } from "../readable-path";
import type { StudioState } from "../studio-state";
import { MarkdownView } from "./markdown-view";
import { findPage, pageTrail, requestProblem, type PageRequest, type PageRequestOp } from "./page-requests";

const TITLES: Record<PageRequestOp, string> = { "add-page": "Request a new page", "rename-page": "Request a new name", "move-page": "Request a move", note: "Leave a note" };

function pageOptions(document: SitemapDocument): { id: string; label: string }[] {
  const visit = (page: SitemapNode, depth: number): { id: string; label: string }[] => [{ id: page.id, label: `${"\u00a0\u00a0".repeat(depth)}${page.title}` }, ...page.children.flatMap((child) => visit(child, depth + 1))];
  return document.root.flatMap((page) => visit(page, 0));
}

/** One form per kind of request. Sending it only adds it to the list. */
export function RequestDialog({ studio, op, page: pathname, onClose }: { studio: StudioState; op: PageRequestOp; page: string; onClose: () => void }): Child {
  const { notes } = studio.map;
  const document = notes.document.value;
  const page = studio.site.index.value?.page(pathname);
  if (!document || !page) return null;
  const node = findPage(document, page.nodeId);
  const entry = page.entry === undefined ? undefined : parseEntryKey(page.entry)?.recordId;
  const title = signal(op === "rename-page" ? node?.title ?? "" : "");
  const slug = signal(op === "rename-page" ? node?.slug ?? "" : "");
  const text = signal("");
  const parent = signal(op === "move-page" ? pageTrail(document, page.nodeId)?.at(-2)?.id ?? "" : page.nodeId);
  const problem = signal<string | null>(null);
  const build = (): PageRequest => {
    const note = text.value.trim();
    switch (op) {
      case "add-page": return { op, parentId: parent.value, title: title.value.trim(), ...(slug.value.trim() ? { slug: slug.value.trim() } : {}), ...(note ? { note } : {}) };
      case "rename-page": return { op, pageId: page.nodeId, ...(title.value.trim() === node?.title ? {} : { title: title.value.trim() }), ...(slug.value.trim() === (node?.slug ?? "") ? {} : { slug: slug.value.trim() }) };
      case "move-page": return { op, pageId: page.nodeId, parentId: parent.value };
      case "note": return { op, pageId: page.nodeId, ...(entry === undefined ? {} : { entryId: entry }), text: note };
    }
  };
  const submit = () => {
    const request = build();
    problem.value = requestProblem(document, request);
    if (problem.value !== null) return;
    notes.addRequest(request);
    onClose();
    studio.frame.notify("Added to the requested changes");
  };
  const named = op === "add-page" || op === "rename-page";
  return (
    <Dialog open class="cms-ui" title={TITLES[op]} onClose={onClose} dismissOnBackdrop={false} footer={<>
      <Button on:click={onClose}>Cancel</Button>
      <Button variant="primary" on:click={submit}>Add to requests</Button>
    </>}>
      <p>{op === "add-page" ? "Pages are set in source code. Your request is kept in a list to hand over." : `${page.title} · ${readablePath(pathname)}`}</p>
      <div class="cms-dialog-form">
        {op === "add-page" || op === "move-page" ? <Field label={op === "add-page" ? "Under" : "New place under"}>{(field) => <Select field={field} modelValue={parent}>{pageOptions(document).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</Select>}</Field> : null}
        {named ? <Field label="Title">{(field) => <Input field={field} modelValue={title} autocomplete="off" />}</Field> : null}
        {named ? <Field label="Slug" kind="Optional" help="The last part of the address: lowercase letters, numbers and hyphens.">{(field) => <Input field={field} modelValue={slug} autocomplete="off" />}</Field> : null}
        {op === "add-page" || op === "note" ? <Field label="Note" kind="Markdown">{(field) => <Textarea field={field} modelValue={text} rows={4} />}</Field> : null}
        <Rebuild value={text}>{(value) => (value.trim() === "" ? null : <section class="cms-note-preview" aria-label="Note preview"><MarkdownView text={value} /></section>)}</Rebuild>
        <Show when={computed(() => problem.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => problem.value ?? "")}</p>}</Show>
      </div>
    </Dialog>
  );
}

/** Every request so far, and the text to hand to whoever maintains the source code. */
export function RequestsDialog({ studio, copy = false, onClose }: { studio: StudioState; copy?: boolean; onClose: () => void }): Child {
  const { notes } = studio.map;
  const none = computed(() => notes.requests.value.length === 0);
  const status = signal("");
  const text = computed(() => { void notes.requests.value; void notes.marks.value; return notes.text(); });
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(text.value);
      status.value = "Copied. Paste it to the agent or person who maintains this site's code.";
    } catch {
      status.value = "The browser did not allow copying. Select the text below and copy it.";
    }
  };
  const clear = () => {
    studio.dialog.value = { kind: "confirm", title: "Clear all requests?", message: "The list is kept in this browser only. Copy it first if someone still needs it.", action: "Clear all", run: () => notes.clearRequests() };
  };
  if (copy) getScope().onActivate(() => { if (!none.value) void copyAll(); });
  return (
    <Dialog open class="cms-ui" size="wide" title="Requested changes" onClose={onClose} footer={<>
      <Button disabled={none} on:click={clear}>Clear all…</Button>
      <Button variant="primary" disabled={none} on:click={() => void copyAll()}><LineIcon name="copy" size={16} />Copy requests</Button>
    </>}>
      <p>Pages are set in source code, so nothing changes here. Copy the list for the agent or person who maintains it.</p>
      <Show when={none} fallback={() => <>
        <ol class="cms-requests" aria-label="Requested changes">
          <For each={computed(() => notes.lines.value.map((line, at) => ({ line, at })))} by={({ line, at }) => `${at} ${line}`}>{(row) => (
            <li><span>{computed(() => row.value.line)}</span><IconButton icon="x" size={15} label={computed(() => `Remove request ${row.value.at + 1}`)} onClick={() => notes.removeRequest(row.value.at)} /></li>
          )}</For>
        </ol>
        <p role="status" class="cms-requests__status">{status}</p>
        <Rebuild value={text}>{(value) => <Textarea aria-label="Text to hand over" readonly rows={10} class="cms-requests__text" modelValue={signal(value)} />}</Rebuild>
      </>}>{() => <p class="cms-none">Nothing requested yet. Open “Page details” on the map and choose what should change.</p>}</Show>
    </Dialog>
  );
}
