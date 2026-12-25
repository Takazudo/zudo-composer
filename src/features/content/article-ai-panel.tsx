import { computed, getScope, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { ProductionProviderIntegration } from "../../app/provider-integration";
import { LineIcon } from "../../components/icons/line-icon";
import { Rebuild } from "../../components/rebuild";
import { Button, Field, Textarea } from "../../components/ui";
import type { ContentEntryRecord, ContentFieldDefinition } from "../../content";
import { EditorialError, type ContentAiInference, type ContentAiProposal, type EditorialField } from "../../content/editorial";
import { Keyed } from "../../runtime";
import { ContentAiCandidateFrame } from "./ai-candidate-frame";
import { aiProposalStale, type ContentAiSession, type EntryAi } from "./ai-session";
import "./article-ai-panel.css";
import "./entry-history.css";

function text(value: unknown): string {
  return value === undefined ? "—" : typeof value === "string" ? value : JSON.stringify(value);
}

export interface ArticleAiPanelProps {
  ai: EntryAi;
  /** The Entry as it is saved now. */
  entry: ReadonlySignal<ContentEntryRecord | undefined>;
  fields: readonly ContentFieldDefinition[];
  /** The site project the candidate is rendered in; without it a fresh Apply stays blocked. */
  integration?: ProductionProviderIntegration;
  /** Why nothing can be asked for or applied right now, or null. */
  blocked: ReadonlySignal<string | null>;
}

type AiPhase = "preparing" | "rendering" | "ready" | "stale" | "expired" | "render-failed" | "blocked" | "applying" | "undoing" | "applied" | "undone";

function phaseOf(session: ContentAiSession, proposal: ContentAiProposal, entry: ContentEntryRecord | undefined, preparing: boolean, hasPreview: boolean): AiPhase {
  if (preparing) return "preparing";
  if (session.pending) return session.pending;
  if (session.undone) return "undone";
  if (session.applied) return "applied";
  if (Date.now() > Date.parse(proposal.expiresAt)) return "expired";
  if (aiProposalStale(entry, proposal)) return "stale";
  if (!hasPreview) return "blocked";
  return session.render.status === "ready" ? "ready" : session.render.status === "failed" ? "render-failed" : session.render.status;
}

function phaseText(phase: AiPhase, session: ContentAiSession): string {
  switch (phase) {
    case "preparing": return "Writing a proposal…";
    case "rendering": return "Showing it on its page. It can be applied once it is there.";
    case "ready": return "Ready to review. Nothing is saved yet.";
    case "stale": return "The entry changed after this proposal was made. Ask for it again.";
    case "expired": return "This proposal expired without being applied. Ask for it again.";
    case "render-failed": return `The page could not show it, so it cannot be applied. ${session.render.message}`;
    case "blocked": return `The page cannot show it, so it cannot be applied. ${session.render.message || "This editor has no preview."}`;
    case "applying": return session.restored ? "Checking whether it was applied…" : "Applying…";
    case "undoing": return "Undoing…";
    case "applied": return session.recovered === "apply" ? "Applied as a new version. It had already been saved." : "Applied as a new version.";
    case "undone": return session.recovered === "undo" ? "Undone. The earlier text was already back as a new version." : "Undone. The earlier text is back as a new version.";
  }
}

/**
 * Bounded AI help with an Entry's text. A proposal is prepared, validated and
 * stored without writing Content; the author sees every changed field, the
 * whole text and the page rendered by the host's own components before Apply.
 * Apply and Undo each append one version, and a reload reads back what the
 * backend committed.
 */
export function ArticleAiPanel({ ai, entry, fields, integration, blocked }: ArticleAiPanelProps): Child {
  const { contentAi, session } = ai;
  const scope = getScope();
  const loaded = signal<{ fields: EditorialField[]; provider: string; canApply: boolean; inference: ContentAiInference } | null>(null);
  const unavailable = signal("Loading…");
  const instruction = signal("");
  const error = signal<string | null>(null);
  const busy = signal<"prepare" | "act" | null>(null);

  scope.onActivate(() => {
    void (async () => {
      const status = await contentAi.status();
      if (status.configured) {
        const scoped = await contentAi.scope(ai.ref);
        if (scope.abortSignal.aborted) return;
        // A provider that cannot run now still leaves saved proposals and their committed results readable.
        loaded.value = { fields: scoped, provider: status.provider, canApply: status.canApply, inference: status.inference };
        await ai.restore();
      } else unavailable.value = "AI proposals are not set up for this project.";
    })().catch((cause: unknown) => { unavailable.value = cause instanceof Error ? cause.message : "AI proposals are unavailable."; });
  });

  const label = (fieldId: string) => fields.find((field) => field.id === fieldId)?.label ?? fieldId;
  const reasonOf = (cause: unknown) => {
    if (!(cause instanceof Error)) return "It did not work. Try again.";
    const refused = cause instanceof EditorialError ? cause.diagnostics : [];
    return [cause.message, ...refused.map(({ fieldId, message }) => `${label(fieldId)}: ${message}`)].join(" ");
  };
  const act = async (kind: "prepare" | "act", work: () => Promise<unknown>) => {
    busy.value = kind; error.value = null;
    try { await work(); }
    catch (cause) { if (!scope.abortSignal.aborted) error.value = reasonOf(cause); }
    finally { if (!scope.abortSignal.aborted) busy.value = null; }
  };
  const proposal = computed<ContentAiProposal | null>(() => { const current = session.value; return current?.result.status === "proposed" ? current.result.proposal : null; });
  const phase = computed(() => { const current = session.value, open = proposal.value; return current && open ? phaseOf(current, open, entry.value, busy.value === "prepare", Boolean(integration)) : null; });
  const waiting = computed(() => busy.value !== null || blocked.value !== null);

  return (
    <Show when={computed(() => loaded.value !== null)} fallback={() => <p class="cms-ai__note" role="status">{unavailable}</p>}>{() => {
      const { fields: open, provider, canApply, inference } = loaded.value!;
      return (
        <div class="cms-ai">
          <p class="cms-ai__note">{`Changes only ${open.map((field) => field.label).join(" and ")}. Nothing is saved until you apply it. Provider: ${provider}.`}</p>
          <Show when={computed(() => blocked.value !== null)}>{() => <p class="cms-ai__warning"><LineIcon name="circle-alert" size={15} />{computed(() => blocked.value ?? "")}</p>}</Show>
          {inference.state === "ready" ? null : <p class="cms-ai__warning" role="status" data-ai-inference={inference.state}><LineIcon name="circle-alert" size={15} />{`New proposals are unavailable: ${inference.message}`}</p>}
          <Field label="What should change?">{(control) => <Textarea field={control} rows={2} modelValue={instruction} />}</Field>
          <div class="cms-ai__actions">
            <Button variant="primary" busy={computed(() => busy.value === "prepare")} disabled={computed(() => waiting.value || !instruction.value.trim() || inference.state === "unavailable")} on:click={() => void act("prepare", () => ai.prepare(instruction.value))}>{computed(() => (phase.value === "stale" || phase.value === "expired" ? "Ask again" : "Ask for a proposal"))}</Button>
            <Show when={computed(() => session.value !== null)}>{() => <Button variant="ghost" disabled={computed(() => busy.value !== null)} on:click={() => ai.discard()}>Discard</Button>}</Show>
          </div>
          <Show when={computed(() => error.value !== null)}>{() => <p class="cms-ai__error" role="alert"><LineIcon name="circle-alert" size={15} />{computed(() => error.value ?? "")}</p>}</Show>
          <Rebuild value={computed(() => { const current = session.value; return current?.result.status === "refused" ? current.result.message : null; })}>{(message) => (message === null ? null : <p class="cms-ai__error" role="alert"><LineIcon name="circle-alert" size={15} />{`Declined: ${message}`}</p>)}</Rebuild>
          <Keyed value={computed(() => (phase.value === null ? null : proposal.value))} by={(value) => value?.id ?? ""}>{(value) => {
            const current = value.value;
            if (!current) return null;
            const applied = computed(() => Boolean(session.value?.applied));
            const undone = computed(() => Boolean(session.value?.undone));
            return (
              <div class="cms-ai__proposal" data-proposal-id={current.id} data-ai-phase={computed(() => phase.value ?? "")}>
                <p role="status">{computed(() => { const live = session.value, now = phase.value; return live && now ? `${phaseText(now, live)} ${current.summary}` : ""; })}</p>
                <table class="cms-diff" aria-label="Proposed changes">
                  <thead><tr><th scope="col">Field</th><th scope="col">Current</th><th scope="col">Proposed</th></tr></thead>
                  <tbody>{current.differences.map((difference) => (
                    <tr data-field-id={difference.fieldId}><th scope="row">{label(difference.fieldId)}</th><td>{text(difference.before)}</td><td>{text(difference.after)}</td></tr>
                  ))}</tbody>
                </table>
                {integration ? (
                  <Show when={computed(() => !applied.value)}>{() => <ContentAiCandidateFrame ai={ai} proposal={current} integration={integration} />}</Show>
                ) : null}
                <details class="cms-ai__text">
                  <summary>Whole text<LineIcon name="chevron-down" size={15} /></summary>
                  {open.map((field) => (
                    <div data-candidate-field={field.id}><b>{field.label}</b><pre>{text(current.candidate[field.id])}</pre></div>
                  ))}
                </details>
                <div class="cms-ai__actions">
                  <Show when={computed(() => !applied.value)} fallback={() => (
                    <Show when={computed(() => !undone.value)}>{() => (
                      <Button disabled={waiting} on:click={() => void act("act", () => ai.run("undo", current.id))}><LineIcon name="undo-2" size={15} />Undo this change</Button>
                    )}</Show>
                  )}>{() => (
                    <Button variant="primary" disabled={computed(() => waiting.value || !canApply || phase.value !== "ready")} on:click={() => void act("act", () => ai.run("apply", current.id))}><LineIcon name="check" size={16} />Apply</Button>
                  )}</Show>
                </div>
                {canApply ? null : <p class="cms-ai__note">Proposals can be read here but not applied.</p>}
              </div>
            );
          }}</Keyed>
        </div>
      );
    }}</Show>
  );
}
