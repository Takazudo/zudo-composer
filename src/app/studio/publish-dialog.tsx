import { computed, For, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { memo } from "../../components/reactive";
import { Rebuild } from "../../components/rebuild";
import { Button } from "../../components/ui";
import type { EditorLabels } from "../editor-locale";
import type { ContentPublishing, PublishChange, PublishPlan } from "../provider-integration";
import { entryKey, typeKey } from "./entry-refs";
import { EntryRow } from "./entry-row";
import { unfinishedEntries } from "./site-data";
import type { StudioState } from "./studio-state";
import { typeIcon } from "./type-list";
import "./dialogs.css";

interface Problem {
  readonly message: string;
  /** What the server calls it. */
  readonly code?: unknown;
}
const problemOf = (cause: unknown, labels: EditorLabels): Problem => ({ message: cause instanceof Error ? cause.message : labels.tryAgain, code: (cause as { code?: unknown } | null)?.code });
/** The refusals that only say someone else was faster. */
const outrun = ({ code }: Problem) => code === "baseline-conflict" || code === "revision-conflict";
/** An Entry that was changed and put back differs from the published one only in its dates. That is nothing to review. */
const visible = ({ change, fields, lifecycle }: PublishChange) => change !== "changed" || fields.length > 0 || lifecycle !== undefined;
const NAMED = 3;

/** What publishing would change, asked of the place it goes to, and the button that does it. */
export function PublishDialog({ studio, publishing, onClose }: { studio: StudioState; publishing: ContentPublishing; onClose: () => void }): Child {
  const { site, frame: { labels } } = studio;
  const scope = getScope();
  const plan = signal<PublishPlan | null>(null);
  const problem = signal<Problem | null>(null);
  const busy = signal(false);
  /** Someone else may have saved or published since this page read either side. */
  const catchUp = () => Promise.all([site.refresh(), site.refreshPublished()]);
  const read = async () => {
    plan.value = null;
    const caughtUp = catchUp();
    try { const next = await publishing.plan(); if (!scope.abortSignal.aborted) plan.value = next; }
    catch (cause) { if (!scope.abortSignal.aborted) problem.value = problemOf(cause, labels); }
    await caughtUp;
  };
  scope.onActivate(() => { void read(); });
  const publish = async (digest: string) => {
    busy.value = true;
    problem.value = null;
    try { await publishing.apply(digest); }
    catch (cause) {
      const refused = problemOf(cause, labels);
      problem.value = outrun(refused) ? { message: labels.publishConflict } : refused;
      await read();
      busy.value = false;
      return;
    }
    busy.value = false;
    studio.frame.notify(labels.publishSuccess);
    onClose();
    await catchUp();
  };
  const changes = computed(() => plan.value?.entries.filter(visible) ?? []);
  const count = computed(() => changes.value.length);
  const structure = computed(() => plan.value?.structureChanged === true);
  const unsaved = computed(() => site.drafts.drafts.value.size);
  /** What the refusal is about, once the content is refused as incomplete: one of these is enough. */
  const unfinished = memo(() => {
    const saved = problem.value?.code === "incomplete" ? site.saved.value : null;
    if (!saved) return [];
    const gaps = unfinishedEntries(saved, site.published.value);
    return (site.index.value?.types ?? []).flatMap(({ entries }) => entries.flatMap((entry) => {
      const fields = gaps.get(entry);
      return fields ? [{ entry, missing: labels.missing(fields.slice(0, NAMED).map(({ label }) => label), Math.max(0, fields.length - NAMED)), fieldId: fields[0]!.id }] : [];
    }));
  }, (left, right) => JSON.stringify(left) === JSON.stringify(right));
  const ready = computed(() => unfinished.value.length === 0);
  const summary = computed(() => {
    if (!ready.value) return labels.incomplete(unfinished.value.length);
    if (!plan.value) return problem.value === null ? labels.comparing : "";
    if (count.value > 0) return labels.publishSummary(count.value);
    return structure.value ? `${labels.noEntryChanges} ${labels.structureChanged}` : labels.alreadyPublished;
  });
  return (
    <Dialog open class="cms-ui" title={labels.publish} closeLabel={labels.close} onClose={() => { if (!busy.value) onClose(); }} footer={<>
      <Button disabled={busy} on:click={onClose}>{labels.cancel}</Button>
      <Button variant="primary" busy={busy} disabled={computed(() => !ready.value || (count.value === 0 && !structure.value))} on:click={() => { if (plan.value) void publish(plan.value.digest); }}>{labels.publish}</Button>
    </>}>
      <Rebuild value={computed(() => (ready.value ? problem.value : null))}>{(told) => (told ? <Refused labels={labels} problem={told} /> : null)}</Rebuild>
      <p role="status">{summary}</p>
      <Show when={computed(() => ready.value && count.value > 0 && structure.value)}>{() => <p>{labels.structureChanged}</p>}</Show>
      <Show when={computed(() => (!ready.value || count.value > 0) && unsaved.value > 0)}>{() => <p>{computed(() => labels.unsavedExcluded(unsaved.value))}</p>}</Show>
      <Show when={ready} fallback={() => (
        <div class="cms-draft-list cms-draft-list--unfinished">
          <For each={unfinished} by={({ entry }) => entry}>{(row) => {
            const { entry } = row.value;
            const toField = () => ({ fieldId: row.value.fieldId });
            return <EntryRow labels={labels} site={site} entry={entry} context states="never" subtitle={computed(() => row.value.missing)} href={computed(() => studio.hrefForEntry(entry, toField()))} onOpen={() => { onClose(); studio.openEntry(entry, toField()); }} />;
          }}</For>
        </div>
      )}>{() => (
        <ul class="cms-rows">
          <For each={changes} by={({ entry }) => entryKey(entry)}>{(row) => <ChangeRow studio={studio} change={row.value} />}</For>
        </ul>
      )}</Show>
    </Dialog>
  );
}

/** Why nothing was published. The site's own rules give one reason a line. */
function Refused({ labels, problem: { code, message } }: { labels: EditorLabels; problem: Problem }): Child {
  return (
    <div class="cms-refused" role="alert">
      <LineIcon name="circle-alert" size={16} />
      {code === "invalid-value" ? <div>
        <p>{labels.publishRefused}</p>
        <ul>{message.split("\n").filter((line) => line.trim()).map((line) => <li>{line}</li>)}</ul>
      </div> : <p>{message}</p>}
    </div>
  );
}

function ChangeRow({ studio: { site, frame: { labels } }, change: { entry, change, fields, lifecycle } }: { studio: StudioState; change: PublishChange }): Child {
  // The project is read again while the list shows, so an Entry another member added gets its name a moment later.
  const type = computed(() => site.index.value?.type(typeKey(entry.providerId, entry.modelId)));
  const title = computed(() => [site.index, site.original].map((index) => index.value?.entry(entryKey(entry))?.title).find((known) => known !== undefined) ?? type.value?.name ?? entry.recordId);
  const effect = change === "added" ? labels.newEntry : change === "removed" ? labels.removed : lifecycle && (lifecycle.to === "published" ? labels.publishedAgain : labels.noLongerPublished);
  const fieldLabels = computed(() => (change === "changed" ? type.value?.model.document.fields.filter(({ id }) => fields.includes(id)).map(({ label }) => label).join(", ") : undefined));
  return (
    <li>
      <LineIcon name={type.value ? typeIcon(type.value) : "file-text"} size={16} />
      <span class="cms-rows__text"><b>{title}</b><small>{computed(() => [type.value?.name, effect, fieldLabels.value].filter((part) => part && part !== title.value).join(" · "))}</small></span>
    </li>
  );
}
