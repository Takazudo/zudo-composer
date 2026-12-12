import { computed, signal, For, getScope, Show, type Child, type ReadonlySignal, type Ref } from "@takazudo/zfb/zudo-react";
import { Dialog } from "../../components/overlay";
import { CompositionPreviewHost } from "../composer/preview";
import type { SiteBuildPlan } from "../../site-project/compiler";
import { hostDocumentPreviewConfigured, savedHostPreviewHref } from "../delivery/host-preview-policy";
import type { AppServices } from "../../app/services";
import { Banner, Button, Checkbox, Chip, cx } from "../../components/ui";
import type { ButtonVariant } from "../../components/ui";
import { LibraryPage } from "../../components/library-page/library-page";
import { PageIcon } from "../../components/icons";
import { Rebuild } from "../../components/rebuild";
import { storeSignal } from "../../runtime";
import type { ReleaseController, ReleaseState } from "./controller";
import type { ReleaseChange, ReleaseCheck, StagedRelease } from "../../site-project/api/types";
import { compareWorkingEntries, groupChecks, type ReviewChoice } from "./review-details";
import type { SiteProject } from "../../site-project/model";
import "./styles.css";

/** Break opportunities preserve copied identity bytes; ordinary prose is untouched. */
function Identity({ value }: { value: string }) { return <code>{value.split(/(?<=[/.:,_-])/u).flatMap((part) => /^[a-f0-9]{32,}$/u.test(part) ? part.match(/.{1,8}/gu)! : [part]).map((part, index) => <span key={index}>{part}<wbr /></span>)}</code>; }

/** An identity that follows the release state; the broken-up text is rebuilt per value. */
function LiveIdentity({ value }: { value: ReadonlySignal<string> }) { return <Rebuild value={value}>{(current) => <Identity value={current} />}</Rebuild>; }

function ReleaseCard({ title, children }: { title: string; children: Child }) {
  return <section class="cms-release__card"><h2 class="cms-release__card-title">{title}</h2>{children}</section>;
}

function StagedData({ project, stage }: { project: SiteProject; stage: StagedRelease }) {
  const pins = stage.assetLock?.pins ?? [];
  return <section class="cms-release__snapshot" aria-label="Verified staged data">
    <h3>{project.name} · staged data</h3>
    <p>Read-only revision <Identity value={stage.revision} /></p>
    <p>Active sitemap · {project.activeSitemap.providerId} / {project.activeSitemap.recordId}</p>
    {project.providers.content.map(provider => <details key={provider.id}>
      <summary>Content · {provider.id} ({provider.entries.length})</summary>
      {provider.entries.map(entry => {
        const model = provider.models.find(item => item.id === entry.modelId);
        return <details class="cms-release__field" key={entry.id}>
          <summary>{model?.document.name ?? entry.modelId} / {entry.id}</summary>
          <dl class="cms-release__facts">{Object.entries(entry.values).map(([id, value]) =>
            <div key={id}><dt>{model?.document.fields.find(field => field.id === id)?.label ?? id}</dt><dd>{JSON.stringify(value)}</dd></div>
          )}</dl>
        </details>;
      })}
    </details>)}
    {(["compositions", "mappings", "sitemaps"] as const).map(domain =>
      <details key={domain}>
        <summary>{domain.charAt(0).toUpperCase() + domain.slice(1)}</summary>
        <ul>{project.providers[domain].map(provider => provider.records.map(record =>
          <li key={provider.id + "/" + record.id}>{record.document.name} · {provider.id} / {record.id}</li>
        ))}</ul>
      </details>
    )}
    <details>
      <summary>Immutable asset versions ({pins.length})</summary>
      <ul>{pins.map(pin => <li key={pin.url + pin.providerId + "/" + pin.assetId + "/" + pin.versionId}>
        {pin.providerId} / {pin.assetId} · {pin.versionId} · <Identity value={pin.checksum} />
      </li>)}</ul>
    </details>
  </section>;
}

function WorkingDetails({ choice, baseline = "Activated" }: { choice: ReviewChoice; baseline?: string }) {
  const { fields = [], source } = choice;
  return <>
    {source ? <a class="cms-release__source" href={source}>Inspect source</a> : null}
    {fields.length ? <details class="cms-release__comparison" open={choice.kind === "changed"}>
      <summary>{fields.length} {fields.length === 1 ? "field" : "fields"} · {baseline} → working</summary>
      {fields.map(field => <div class="cms-release__field" key={field.id}>
        <strong>{field.href ? <a href={field.href}>{field.label}</a> : field.label}</strong>
        <dl class="cms-release__facts">
          <div><dt>{baseline}</dt><dd>{field.before}</dd></div>
          <div><dt>Working</dt><dd>{field.after}</dd></div>
        </dl>
      </div>)}
    </details> : null}
  </>;
}

/**
 * A `Button` whose variant follows the phase. `Button` fixes its variant at
 * setup, and remounting it on every phase change would drop the focus the
 * author just used to advance the pipeline, so the same markup is bound here.
 */
function PhaseButton({ variant, disabled, onClick, children }: { variant: ReadonlySignal<ButtonVariant>; disabled: ReadonlySignal<boolean>; onClick: () => void; children: Child }) {
  return <button type="button" class={computed(() => cx("cms-btn", variant.value !== "default" && `cms-btn--${variant.value}`))} disabled={disabled} on:click={() => onClick()}>{children}</button>;
}

export interface ReleaseRouteProps {
  /** The shell's route services; the release session itself is application-lifetime and arrives as `controller`. */
  services?: AppServices;
  hostedDemo?: boolean;
  controller: ReleaseController;
  href(change: ReleaseChange | ReleaseCheck): string | null;
  /** Called on `pointerdown` and Enter activation of the live working-preview link, before the browser opens it — a head start for a session flush, never a gate. */
  onBeforeNewTab?: () => void;
}

type Step = "review" | "approve" | "apply" | "build" | "activate" | "newReview";
const PRIMARY_STEP: Record<ReleaseState["phase"], Step> = { inspect: "review", reviewed: "approve", approved: "apply", staged: "build", built: "activate", activated: "newReview", uncertain: "newReview" };

function StagePages({ build, services }: { build: SiteBuildPlan; services: AppServices }) {
  const path = signal(build.routes[0]?.pathname);
  const route = computed(() => build.routes.find(item => item.pathname === path.value));
  return <section class="cms-release__snapshot" aria-label="Staged page preview">
    <p>Read-only staged pages · Choose a visitor path to see the reviewed content before building.</p>
    <select class="cms-release__path" aria-label="Staged visitor path" on:change={event => { path.value = event.currentTarget.value; }}>
      {build.routes.map(item => <option key={item.pathname} value={item.pathname}>{`${item.pathname} · ${item.displayTitle}`}</option>)}
    </select>
    <Rebuild value={route}>{item => {
      if (!item) return <p role="alert">No staged route available.</p>;
      const { document, local, linkedSource } = item.composition;
      const failure = signal("");
      return <Rebuild value={failure}>{message => message ? <p role="alert">{message}</p> :
        <CompositionPreviewHost enlargeable={false} scrollable title="Staged visitor page" componentProvider={services.workspace.integration.componentProvider}
          document={null} snapshot={{ document, localRecordId: local.recordId,
            visitor: { pathname: item.pathname, providerId: local.providerId, routeRecordId: item.composition.routeRecordId, sourceProviderId: linkedSource?.ref.providerId },
            ...(linkedSource ? { linked: {
            sourceRecordId: linkedSource.ref.recordId, sourceDocument: linkedSource.document, outlet: linkedSource.outlet,
          } } : {}) }} onError={reason => { failure.value = reason; }} />}</Rebuild>;
    }}</Rebuild>
  </section>;
}

export function ReleaseRoute({ services, controller, href, hostedDemo = false, onBeforeNewTab }: ReleaseRouteProps) {
  const scope = getScope();
  const previewTrigger: Ref<HTMLButtonElement> = { current: null };
  const state = storeSignal(scope, controller);
  scope.onActivate(() => { if (!controller.getSnapshot().working) void controller.inspect(); return () => controller.closePreview(); });
  const blocked = computed(() => state.value.busy || state.value.gateBlocked);
  const writeDisabled = computed(() => blocked.value || !controller.available);
  const exportWorking = () => { const source = controller.exportProject(); if (!source) return; const url = URL.createObjectURL(new Blob([source], { type: "application/json" })); const anchor = document.createElement("a"); anchor.href = url; anchor.download = "working-site-project.json"; anchor.click(); URL.revokeObjectURL(url); };
  // Highlight the phase's step even while blocked; styling never enables an action.
  const primaryStep = computed(() => PRIMARY_STEP[state.value.phase]);
  const variantFor = (step: Step, otherwise: ButtonVariant = "default") => computed<ButtonVariant>(() => primaryStep.value === step ? "primary" : otherwise);
  const phaseIs = (phase: ReleaseState["phase"]) => computed(() => state.value.phase === phase);
  const plan = computed(() => {
    const { staged, plan } = state.value;
    return staged && staged.planDigest !== plan?.planDigest ? null : plan;
  });
  const stageComparison = computed(() => {
    const current = plan.value;
    const { staged, working, phase } = state.value;
    if (!current || !working || !staged || phase === "uncertain" || phase === "approved" ||
        working.id !== staged.projectId || current.buildId !== staged.buildId ||
        current.projectRevision !== staged.revision || !current.selection.length) return null;
    return compareWorkingEntries(current.selection.map(({ ref }) => ({ ref, kind: "changed" })), current.candidate, working);
  });
  const pipeline: Ref<HTMLDivElement> = { current: null };
  const choiceKey = (choice: ReleaseState["choices"][number]) => JSON.stringify(choice.ref);
  return <LibraryPage class="cms-release-route" icon={PageIcon} title="Review & release" purpose={hostedDemo ? "Inspect and export the disposable working project." : "Inspect, stage, build and activate a local release."}><div class="cms-release__body">
    <div class="cms-release__notices">
      <p>{hostedDemo ? "This hosted demo has no release server. Working changes stay in this tab." : "Local release only — activation is not hosted deployment."}</p>
      <Banner tone="info">{computed(() => `${state.value.message} Current step: ${state.value.phase}.`)}</Banner>
      <Show when={computed(() => !!state.value.error)}>{() => <Banner tone="err">{computed(() => state.value.error ?? "")}</Banner>}</Show>
      <Show when={computed(() => state.value.changed)}>{() => <Banner tone="warn">Working or release state changed. An unstaged approval is invalid; an exact staged build remains separate from newer drafts.</Banner>}</Show>
      {!controller.available ? <Banner tone="info">{hostedDemo ? "Local release server unavailable." : "Static read-only mode."} Inspect or export the working project; review, staging and activation require a direct loopback connection to the local development server.</Banner> : null}
      <Show when={computed(() => state.value.gateBlocked && !state.value.busy)}>{() => <Banner tone="warn">Workspace replacement is in progress. Release operations are unavailable until it finishes.</Banner>}</Show>
    </div>
    <div class="cms-release__jump">
      <Button size="sm" on:click={() => {
        pipeline.current?.focus();
        pipeline.current?.scrollIntoView({ block: "nearest" });
      }}>Jump to release actions</Button>
    </div>
    <div class="cms-release__grid">
      <div class="cms-release__column">
        <Rebuild value={plan}>{(current) => current ? <>
          <ReleaseCard title="Candidate changes"><ul>{current.changes.map((change, index) => { const link = href(change); return <li key={index}>{change.kind} · {change.domain} · {link ? <a href={link}>{change.providerId} / {change.recordId}</a> : `${change.providerId} / ${change.recordId}`}</li>; })}</ul></ReleaseCard>
          <ReleaseCard title="Affected"><ul>{current.affected.map((item, index) => <li key={index}>{item.kind} · <Identity value={item.identity} /> · {item.reason}</li>)}</ul></ReleaseCard>
          <p class="cms-release__digest">Approval digest: <Identity value={current.planDigest} /></p>
        </> : null}</Rebuild>
        <ReleaseCard title="Working changes">
          <Show when={computed(() => !!state.value.working && controller.available)}>{() =>
            <p role="status">{computed(() => state.value.staged
              ? `${state.value.choices.length} Content changes at inspection. Selection is locked while inspecting a stage.`
              : `${state.value.selection.length} of ${state.value.choices.length} Content changes selected`)}</p>
          }</Show>
          <p>Selection changes only the candidate. Unselected published entries retain their activated values; unselected new drafts stay private. Unpublish intent is set in the Content editor.</p>
          <div class="cms-release__choices"><For each={computed(() => state.value.choices)} by={choiceKey}>{(choice) => {
            const selected = computed(() => state.value.selection.some(({ ref }) => ref.providerId === choice.value.ref.providerId && ref.modelId === choice.value.ref.modelId && ref.recordId === choice.value.ref.recordId));
            return <div class="cms-release__choice"><Checkbox disabled={computed(() => writeDisabled.value || !!state.value.staged)} checked={selected} onCheckedChange={(checked) => controller.select(choice.value, checked)} label={computed(() => `${choice.value.kind}: ${choice.value.ref.providerId} / ${choice.value.ref.modelId} / ${choice.value.ref.recordId}`)} /><Rebuild value={choice}>{(current) => <WorkingDetails choice={current} />}</Rebuild></div>;
          }}</For></div>
          <Show when={computed(() => !!state.value.working && controller.available && state.value.choices.length === 0)}>{() => <p>No selectable Content changes in the inspected snapshot.</p>}</Show>
          {!controller.available ? <p>Comparisons require an activated baseline from the local release server.</p> : null}
        </ReleaseCard>
      </div>
      <div class="cms-release__column">
        <Rebuild value={plan}>{(current) => current ? <ReleaseCard title="Preflight checks">
          {groupChecks(current.checks).map(({ severity, name, items }) => <section key={severity + name}>
            <h3 class="cms-release__owner"><Chip tone={severity === "blocking" ? "err" : "neutral"}>{severity}</Chip> {name} ({items.length})</h3>
            <ul>{items.map((check, index) => {
              const link = href(check) ?? (name === "Content" ? "/content" : name === "Assets" ? "/assets" : name === "Compositions" ? "/composer" : null);
              return <li key={index}>{check.code}: {check.message} <Identity value={check.path} />{link ? <> <a href={link}>Inspect source</a></> : null}</li>;
            })}</ul>
          </section>)}
        </ReleaseCard> : null}</Rebuild>
        <div class="cms-release__actions" ref={pipeline} tabindex={-1} role="group" aria-label="Release pipeline">
          <PhaseButton disabled={computed(() => writeDisabled.value || !!state.value.staged)} variant={variantFor("review")} onClick={() => void controller.review()}>Run release checks</PhaseButton>
          <PhaseButton disabled={computed(() => writeDisabled.value || state.value.phase !== "reviewed" || state.value.changed || !!state.value.plan?.checks.some(({ severity }) => severity === "blocking"))} variant={variantFor("approve")} onClick={() => controller.approve()}>Approve reviewed candidate</PhaseButton>
          <PhaseButton disabled={computed(() => writeDisabled.value || !phaseIs("approved").value)} variant={variantFor("apply")} onClick={() => void controller.apply()}>Apply / stage exact candidate</PhaseButton>
          <PhaseButton disabled={computed(() => writeDisabled.value || state.value.phase !== "staged")} variant={variantFor("build")} onClick={() => void controller.build()}>Build staged candidate</PhaseButton>
          <PhaseButton disabled={computed(() => writeDisabled.value || state.value.phase !== "built")} variant={variantFor("activate")} onClick={() => void controller.activate()}>Activate locally</PhaseButton>
          <Button disabled={computed(() => writeDisabled.value || state.value.phase !== "activated")} on:click={() => void controller.reconcile()}>Retry publication reconciliation</Button>
          <Button disabled={computed(() => writeDisabled.value || state.value.phase !== "staged")} variant="danger" on:click={() => void controller.discard()}>Discard unbuilt stage</Button>
          <PhaseButton disabled={computed(() => blocked.value || state.value.phase === "uncertain")} variant={variantFor("newReview")} onClick={() => controller.newReview()}>Review remaining working changes</PhaseButton>
        </div>
        <ReleaseCard title="Local snapshot">
          <dl class="cms-release__facts">
            <div><dt>Working project</dt><dd>{computed(() => state.value.working?.name ?? "Awaiting inspection")}</dd></div>
            <div><dt>Activated local build:</dt><dd><LiveIdentity value={computed(() => state.value.active?.buildId ?? "None inspected")} /></dd></div>
            <div><dt>Exact staged build:</dt><dd><LiveIdentity value={computed(() => state.value.staged?.buildId ?? "None")} /></dd></div>
            <div><dt>Completed artifact:</dt><dd><LiveIdentity value={computed(() => state.value.completed?.identity.buildId ?? "None inspected")} /></dd></div>
          </dl>
          <Show when={computed(() => !!state.value.staged)}>{() => <p>Working preview follows the workspace. It can differ from the staged revision.</p>}</Show>
          <Show when={computed(() => controller.available && !!state.value.staged && !!state.value.stageGeneration && ["staged", "built", "activated"].includes(state.value.phase))}>{() => <>
            <Button disabled={blocked} on:click={() => void controller.inspectStagedProject()}>Inspect staged data</Button>
            {services && !hostedDemo && (hostDocumentPreviewConfigured
              ? <p>Staged page preview unavailable. This host requires an exact-release document renderer.</p>
              : <>
                <Button elementRef={previewTrigger} disabled={blocked} on:click={() => void controller.inspectStagedProject(true)}>Preview staged pages</Button>
                <Rebuild value={computed(() => state.value.stagedPreview)}>{build => build && <>
                  <Dialog open size="full" class="cms-release__preview" closeLabel="Close staged preview"
                    title={`Staged preview · ${state.value.staged?.buildId.slice(0, 12)}`}
                    onClose={() => { controller.closePreview(); queueMicrotask(() => previewTrigger.current?.focus()); }}>
                    <StagePages build={build} services={services} />
                  </Dialog>
                </>}</Rebuild>
              </>)}
            <Rebuild value={computed(() => state.value.stagedProject)}>{project => project && state.value.staged
              ? <StagedData project={project} stage={state.value.staged} /> : null}</Rebuild>
          </>}</Show>
          <Rebuild value={stageComparison}>{(comparisons) => comparisons ? <details>
            <summary>Compare staged Content with inspected drafts</summary>
            <p>Use Inspect current state to refresh working values. The staged revision stays fixed.</p>
            {comparisons.map(choice => <div class="cms-release__field" key={choiceKey(choice)}>
              <strong>{choice.ref.providerId} / {choice.ref.modelId} / {choice.ref.recordId}</strong>
              {choice.fields?.length ? <WorkingDetails choice={choice} baseline="Staged" /> : <p>No field value differences.</p>}
            </div>)}
          </details> : null}</Rebuild>
          <nav class="cms-release__links" aria-label="Release destinations"><a href={hostDocumentPreviewConfigured ? savedHostPreviewHref : "/website-preview"} target="_blank" rel="noopener" on:pointerdown={() => onBeforeNewTab?.()} on:keydown={(event) => { if (event.key === "Enter") onBeforeNewTab?.(); }}>{hostDocumentPreviewConfigured ? "Saved host page preview" : "Live working preview"}</a>{hostDocumentPreviewConfigured ? <span>Activated release preview unavailable: this host requires an exact-release document renderer. Current saved workspace preview is not the activated release.</span> : <a href="/site" target="_blank" rel="noopener">{hostedDemo ? "Demo website preview" : "Activated local website (not deployed)"}</a>}</nav>
          <div class="cms-release__tools">
          <Button disabled={blocked} on:click={() => void controller.inspect()}>Inspect current state</Button>
          <Button disabled={computed(() => !state.value.working || blocked.value)} on:click={exportWorking}>Export working JSON</Button>
          </div>
        </ReleaseCard>
        <ReleaseCard title="Retained server stages">
          <p>{hostedDemo ? "No release server is connected to this demo; there are no retained server stages." : "These records come from the local release catalog, including stages created in another tab or through the CLI. Selecting one never replaces working drafts."}</p>
          <ul class="cms-release__stages"><For each={computed(() => state.value.retainedStages)} by={(stage) => `${stage.projectId}:${stage.buildId}:${stage.stageGeneration}`}>{(stage) => { const current = stage.value; return <li><span class="cms-release__stage-identity"><Identity value={`${current.projectId} / ${current.buildId}`} /> · incarnation {current.stageGeneration}</span> <Button disabled={writeDisabled} on:click={() => void controller.selectStage(stage.value)}>Inspect stage {current.buildId.slice(0, 8)}</Button></li>; }}</For></ul>
        </ReleaseCard>
      </div>
    </div>
  </div></LibraryPage>;
}
