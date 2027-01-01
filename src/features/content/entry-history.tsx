import { computed, For, getScope, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { defaultEditorLabels, type EditorLabels } from "../../app/editor-locale";
import { formatMoment } from "../../components/format-moment";
import { LineIcon } from "../../components/icons/line-icon";
import { Rebuild } from "../../components/rebuild";
import { Button } from "../../components/ui";
import type { ContentEntryRef, ContentFieldDefinition } from "../../content";
import { EditorialError, type ContentEditorialBoundary, type EditorialComparison, type EditorialFieldDiagnostic, type EditorialRevision } from "../../content/editorial";
import "./entry-history.css";

const PAGE_SIZE = 10;

export interface EntryHistoryProps {
  labels?: EditorLabels;
  editorial: ContentEditorialBoundary;
  /** Fixed for this history's lifetime. */
  entry: ContentEntryRef;
  fields: readonly ContentFieldDefinition[];
  /** A value in words; read in a computed, it follows what it needs to look up. */
  say(field: ContentFieldDefinition, value: JsonValue): string;
  /** Changes whenever a save lands, so the list follows the editor. */
  refreshKey: ReadonlySignal<string | number>;
  /** Why nothing can be restored right now, or null. */
  blocked: ReadonlySignal<string | null>;
  onRestored(): Promise<void>;
}

/**
 * The Entry's saved versions. Compare shows one against the values saved now;
 * Restore writes its values as a new version, so nothing in the list is ever
 * replaced.
 */
export function EntryHistory({ labels = defaultEditorLabels, editorial, entry, fields, say, refreshKey, blocked, onRestored }: EntryHistoryProps): Child {
  const scope = getScope();
  const operations = new Map([
    ["initial", labels.initial], ["save", labels.saved], ["set-fields", labels.edited],
    ["restore-revision", labels.restoredAction], ["remove-field", labels.removedField],
  ]);
  const sources = new Map([
    ["content-editor", labels.editor], ["content-ai", labels.aiProposal], ["content-store", labels.project],
    ["existing-content", labels.project], ["hosted-authoring", labels.editor], ["hosted-authoring-seed", labels.project],
  ]);
  const revisions = signal<readonly EditorialRevision[]>([]);
  const cursor = signal<string | null>(null);
  const status = signal(labels.loading);
  const restored = signal("");
  const comparison = signal<{ revisionId: string; value: EditorialComparison } | null>(null);
  const refusal = signal<{ message: string; diagnostics: readonly EditorialFieldDiagnostic[] } | null>(null);
  const busy = signal<string | null>(null);
  const generation = signal(0);
  const reading = signal(false);
  const label = (fieldId: string) => fields.find((field) => field.id === fieldId)?.label ?? fieldId;
  const words = (fieldId: string, value: JsonValue | undefined) => computed(() => {
    const field = fields.find((candidate) => candidate.id === fieldId);
    if (value === undefined) return "—";
    return (field ? say(field, value) : typeof value === "string" ? value : JSON.stringify(value)) || "—";
  });
  const refuse = (cause: unknown) => {
    if (scope.abortSignal.aborted) return;
    refusal.value = { message: cause instanceof Error ? cause.message : labels.tryAgain, diagnostics: cause instanceof EditorialError ? cause.diagnostics : [] };
  };

  let load = 0;
  // Computeds rerun their readers on every upstream change, so the trigger is compared by value.
  let requested: string | null = null;
  scope.effect(() => {
    const trigger = `${refreshKey.value}\u0000${generation.value}`;
    if (trigger === requested) return;
    requested = trigger;
    const current = ++load;
    const live = () => current === load && !scope.abortSignal.aborted;
    void editorial.listRevisions({ entry, limit: PAGE_SIZE }).then((page) => {
      if (!live()) return;
      revisions.value = page.revisions; cursor.value = page.nextCursor;
      status.value = page.revisions.length ? "" : labels.noVersions;
    }, (cause: unknown) => { if (live()) status.value = cause instanceof Error ? cause.message : labels.historyUnavailable; });
  });

  const loadOlder = async () => {
    const from = cursor.value, list = load;
    if (!from || reading.value) return;
    reading.value = true;
    try {
      const page = await editorial.listRevisions({ entry, limit: PAGE_SIZE, cursor: from });
      // A save meanwhile starts the list over, and this page belongs to the list before it.
      if (scope.abortSignal.aborted || list !== load) return;
      revisions.value = [...revisions.value, ...page.revisions]; cursor.value = page.nextCursor;
    } catch (cause) { refuse(cause); }
    finally { if (!scope.abortSignal.aborted) reading.value = false; }
  };
  const compare = async (revisionId: string) => {
    if (comparison.value?.revisionId === revisionId) { comparison.value = null; return; }
    try {
      const value = await editorial.compare({ entry, from: { revisionId }, to: { perspective: "working" } });
      if (!scope.abortSignal.aborted) comparison.value = { revisionId, value };
    } catch (cause) { refuse(cause); }
  };
  const restore = async (revision: EditorialRevision) => {
    busy.value = revision.id; refusal.value = null; restored.value = "";
    try {
      const { expected } = await editorial.readEntry({ entry, perspective: "working" });
      await editorial.restoreRevision({ entry, revisionId: revision.id, expected, operationKey: `restore-${crypto.randomUUID()}` });
      await onRestored();
      if (scope.abortSignal.aborted) return;
      comparison.value = null;
      restored.value = labels.restored(revision.sequence);
      generation.value += 1;
    } catch (cause) { refuse(cause); }
    finally { if (!scope.abortSignal.aborted) busy.value = null; }
  };

  const said = computed(() => restored.value || status.value);
  return (
    <div class="cms-history">
      <Show when={computed(() => said.value !== "")}>{() => <p class="cms-history__status" role="status">{said}</p>}</Show>
      <Show when={computed(() => blocked.value !== null)}>{() => <p class="cms-history__status">{computed(() => blocked.value ?? "")}</p>}</Show>
      <Rebuild value={refusal}>{(current) => current ? (
        <div class="cms-history__refusal" role="alert">
          <p><LineIcon name="circle-alert" size={15} />{current.message}</p>
          {current.diagnostics.length ? <ul>{current.diagnostics.map((item) => <li><b>{label(item.fieldId)}</b>: {item.message}</li>)}</ul> : null}
        </div>
      ) : null}</Rebuild>
      <ol class="cms-history__list" hidden={computed(() => revisions.value.length === 0)}>
        <For each={revisions} by={(revision) => revision.id}>{(slot, index) => {
          const revision = slot.value;
          const open = computed(() => (comparison.value?.revisionId === revision.id ? comparison.value.value : null));
          return (
            <li data-revision-sequence={revision.sequence}>
              <div class="cms-history__row">
                <span class="cms-history__number">{revision.sequence}</span>
                <span class="cms-history__what">
                  <b>{operations.get(revision.operation.kind) ?? revision.operation.kind}</b>
                  <span><time datetime={revision.createdAt}>{formatMoment(revision.createdAt)}</time> · {sources.get(revision.source) ?? revision.source}</span>
                </span>
                <Show when={computed(() => index.value > 0)} fallback={() => <span class="cms-history__now">{labels.current}</span>}>{() => <>
                  <Button size="sm" variant="ghost" aria-label={labels.compareVersion(revision.sequence)} aria-expanded={computed(() => open.value !== null)} on:click={() => void compare(revision.id)}>{labels.compare}</Button>
                  <Button size="sm" aria-label={labels.restoreVersion(revision.sequence)} busy={computed(() => busy.value === revision.id)} disabled={computed(() => busy.value !== null || blocked.value !== null)} on:click={() => void restore(revision)}><LineIcon name="rotate-ccw" size={14} />{labels.restore}</Button>
                </>}</Show>
              </div>
              <Rebuild value={open}>{(value) => value === null ? null : value.differences.length ? (
                <table class="cms-diff">
                  <thead><tr><th scope="col">{labels.field}</th><th scope="col">{labels.version(revision.sequence)}</th><th scope="col">{labels.current}</th></tr></thead>
                  <tbody>{value.differences.map((difference) => (
                    <tr data-field-id={difference.fieldId}>
                      <th scope="row">{difference.removedFromDefinition ? labels.removedFieldName(difference.label) : label(difference.fieldId)}</th>
                      <td>{words(difference.fieldId, difference.before)}</td>
                      <td>{words(difference.fieldId, difference.after)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              ) : <p class="cms-history__status">{labels.sameValues}</p>}</Rebuild>
            </li>
          );
        }}</For>
      </ol>
      <Show when={computed(() => cursor.value !== null)}>{() => <Button size="sm" busy={reading} on:click={() => void loadOlder()}>{labels.olderVersions}</Button>}</Show>
    </div>
  );
}
