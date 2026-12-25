import { computed, For, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { Dialog } from "../../components/overlay";
import { Button } from "../../components/ui";
import type { ContentPublishing, PublishChange, PublishPlan } from "../provider-integration";
import { entryKey, typeKey } from "./entry-refs";
import type { StudioState } from "./studio-state";
import { typeIcon } from "./type-list";
import "./dialogs.css";

const reason = (cause: unknown) => (cause instanceof Error ? cause.message : "It did not work. Try again.");
/** The refusals that only say someone else was faster. */
const outrun = (cause: unknown) => ["baseline-conflict", "revision-conflict"].includes(String((cause as { code?: unknown } | null)?.code));

/** What publishing would change, asked of the place it goes to, and the button that does it. */
export function PublishDialog({ studio, publishing, onClose }: { studio: StudioState; publishing: ContentPublishing; onClose: () => void }): Child {
  const { site } = studio;
  const scope = getScope();
  const plan = signal<PublishPlan | null>(null);
  const problem = signal<string | null>(null);
  const busy = signal(false);
  const read = async () => {
    plan.value = null;
    try { const next = await publishing.plan(); if (!scope.abortSignal.aborted) plan.value = next; }
    catch (cause) { if (!scope.abortSignal.aborted) problem.value = reason(cause); }
  };
  scope.onActivate(() => { void read(); });
  const publish = async (digest: string) => {
    busy.value = true;
    problem.value = null;
    try { await publishing.apply(digest); }
    catch (cause) {
      problem.value = outrun(cause) ? "Something changed since this list was made, so nothing was published. Check the list again." : reason(cause);
      await read();
      busy.value = false;
      return;
    }
    busy.value = false;
    studio.frame.notify("Published to the CMS");
    onClose();
    await Promise.all([site.refresh(), site.refreshPublished()]);
  };
  const count = computed(() => plan.value?.entries.length ?? 0);
  const unsaved = computed(() => site.drafts.drafts.value.size);
  const summary = computed(() => {
    if (!plan.value) return problem.value === null ? "Comparing with the published content…" : "";
    return count.value === 0 ? "Everything saved is published already." : `${count.value} ${count.value === 1 ? "entry changes" : "entries change"} in the published content.`;
  });
  return (
    <Dialog open class="cms-ui" title="Publish" onClose={() => { if (!busy.value) onClose(); }} footer={<>
      <Button disabled={busy} on:click={onClose}>Cancel</Button>
      <Button variant="primary" busy={busy} disabled={computed(() => count.value === 0)} on:click={() => { if (plan.value) void publish(plan.value.digest); }}>Publish</Button>
    </>}>
      <Show when={computed(() => problem.value !== null)}>{() => <p class="cms-refused" role="alert"><LineIcon name="circle-alert" size={16} />{computed(() => problem.value ?? "")}</p>}</Show>
      <p role="status">{summary}</p>
      <Show when={computed(() => count.value > 0 && unsaved.value > 0)}>{() => <p>{computed(() => `Text you have not saved stays out: ${unsaved.value} ${unsaved.value === 1 ? "entry" : "entries"}.`)}</p>}</Show>
      <ul class="cms-rows">
        <For each={computed(() => plan.value?.entries ?? [])} by={({ entry }) => entryKey(entry)}>{(row) => <ChangeRow studio={studio} change={row.value} />}</For>
      </ul>
    </Dialog>
  );
}

function ChangeRow({ studio: { site }, change: { entry, change, fields } }: { studio: StudioState; change: PublishChange }): Child {
  const type = site.index.value?.type(typeKey(entry.providerId, entry.modelId));
  const known = [site.index, site.original].map((index) => index.value?.entry(entryKey(entry))).find((info) => info !== undefined);
  const labels = type?.model.document.fields.filter(({ id }) => fields.includes(id)).map(({ label }) => label) ?? [];
  const what = change === "added" ? "New entry" : change === "removed" ? "Removed" : labels.join(", ") || "No longer published";
  return (
    <li>
      <LineIcon name={type ? typeIcon(type) : "file-text"} size={16} />
      <span class="cms-rows__text"><b>{known?.title ?? type?.name ?? entry.recordId}</b><small>{[type?.name, what].filter(Boolean).join(" · ")}</small></span>
    </li>
  );
}
