import { computed, getScope, Show, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import type { ContentEntryRecord } from "../../content/model";
import type { ContentSaveStatus } from "./controller";
import type { HostContentContext, HostContentDocument } from "../../shared/host-content-preview";
import type { ProductionProviderIntegration } from "../../app/provider-integration";
import { Button, Field, Select, type FieldControl } from "../../components/ui";
import { Rebuild } from "../../components/rebuild";
import { toSignal, type MaybeSignal } from "../../components/reactive";
import { nativeContentRead } from "../native-editing/session";
import { acceptHostDocumentMessage, matchesHostDocumentFrame } from "../host-document/protocol";
import { canonicalStringifyJson } from "../../site-project/model/canonical";
import type { JsonValue } from "@zudo-composer/component-contract";
const recordJson = (entry: ContentEntryRecord) => canonicalStringifyJson(entry as unknown as JsonValue);

export interface SavedHostContentPreviewProps {
  comparison?: import("@takazudo/zfb/zudo-react").ReadonlySignal<{ draft: boolean } | null> | undefined;
  onHead?: (text: string, head?: HTMLHeadElement, draft?: boolean, status?: string) => void;
  page?: { sitemapProviderId: string; sitemapId: string; pageId: string };
  providerId: string;
  entry: MaybeSignal<ContentEntryRecord>;
  saveStatus: MaybeSignal<ContentSaveStatus>;
  /** The mounted workspace's provider graph (`services.workspace.integration`); absent outside a native workspace. */
  onField?: (fieldId: string) => void;
  integration?: ProductionProviderIntegration;
}

/** A saved route, optionally rendered with a field overlay on its captured revision. */
export function SavedHostContentPreview({ comparison, onHead, page, providerId, entry: entryProp, saveStatus: saveStatusProp, integration, onField }: SavedHostContentPreviewProps): Child {
  const scope = getScope();
  const entry = toSignal(entryProp);
  const saveStatus = toSignal(saveStatusProp);
  const workspaceId = integration?.workspace.id;
  const context = signal<HostContentContext | null>(null);
  const document = signal<HostContentDocument | null>(null);
  const error = signal<string | null>(null);
  const busy = signal(false), current = signal(false);
  const selection = signal("");
  let sequence = 0, invalid = false, acknowledged: Document | null = null;
  const markers = signal(false);
  const device = signal("Desktop");
  const frame: Ref<HTMLIFrameElement> = { current: null };
  const ownerRef = () => { const value = entry.value; return { providerId, modelId: value.modelId, recordId: value.id }; };
  const clear = () => { sequence++; invalid = true; acknowledged = null; current.value = false; document.value = null; context.value = null; busy.value = false; };
  const refresh = async () => {
    clear(); if (!workspaceId) { error.value = "Open a native workspace to preview saved Content."; return; }
    invalid = false; const request = sequence; const ref = ownerRef(); busy.value = true; error.value = null;
    try {
      const value = await nativeContentRead<HostContentContext>("content-preview-context", { workspaceId, entry: ref });
      if (request !== sequence || scope.abortSignal.aborted) return;
      if (value.workspaceId !== workspaceId || (value.entry.providerId !== ref.providerId || value.entry.modelId !== ref.modelId || value.entry.recordId !== ref.recordId) || value.mode !== "saved-page") throw new Error("Saved Content context belongs to a different owner.");
      if (!page) { context.value = value; return; }
      const uses = value.uses.filter(use => use.sitemapProviderId === page.sitemapProviderId &&
        use.sitemapId === page.sitemapId && use.pageId === page.pageId);
      selection.value = uses.length === 1 ? "0" : "";
      context.value = { ...value, uses };
      if (uses.length === 1) await choose("0");
    } catch (cause) { if (request === sequence && !scope.abortSignal.aborted) error.value = cause instanceof Error ? cause.message : "Saved Content context unavailable."; }
    finally { if (request === sequence && !scope.abortSignal.aborted) busy.value = false; }
  };
  const ownerKey = computed(() => JSON.stringify([entry.value.modelId, entry.value.id]));
  let loadedOwner: string | null = null;
  scope.onCleanup(() => { sequence++; });
  scope.effect(() => {
    const key = ownerKey.value;
    if (key === loadedOwner) return;
    loadedOwner = key;
    void refresh();
  });
  scope.onActivate(() => {
    const invalidate = () => { clear(); error.value = "Saved workspace changed. Refresh affected pages."; };
    window.addEventListener("native-authoring-invalidated", invalidate); window.addEventListener("native-authoring-stale", invalidate); window.addEventListener("native-authoring-disconnected", invalidate);
    const stop = integration?.subscribeChanges((channel) => { if (channel !== "sessions") invalidate(); });
    return () => { stop?.(); window.removeEventListener("native-authoring-invalidated", invalidate); window.removeEventListener("native-authoring-stale", invalidate); window.removeEventListener("native-authoring-disconnected", invalidate); };
  });
  let draftInput: string | undefined;
  scope.effect(() => {
    const latest = recordJson(entry.value);
    if (draftInput !== undefined && draftInput !== latest) {
      draftInput = undefined;
      sequence++;
      acknowledged = null;
      document.value = null;
      current.value = false;
      busy.value = false;
      error.value = "Draft changed. Select the affected page again.";
    }
  });
  const choose = async (index: string, overlay = false) => {
    draftInput = overlay ? recordJson(entry.value) : undefined;
    document.value = null; current.value = false; acknowledged = null; const request = ++sequence;
    const captured = context.value;
    const use = captured?.uses[Number(index)]; if (!captured || index === "" || !use || !workspaceId) return;
    busy.value = true; error.value = null; invalid = false;
    try {
      const local = entry.value;
      if (overlay && local.generation !== captured.record.generation) throw new Error("Entry changed. Refresh affected pages.");
      const values = Object.fromEntries(Object.entries(local.values).filter(([id, value]) =>
        !Object.hasOwn(captured.record.values, id) || canonicalStringifyJson(value) !== canonicalStringifyJson(captured.record.values[id]!)));
      const clear = Object.keys(captured.record.values).filter(id => !Object.hasOwn(local.values, id));
      if (overlay && !Object.keys(values).length && !clear.length) throw new Error("No field differences to preview.");
      const value = await nativeContentRead<HostContentDocument>("content-document-preview", { workspaceId, entry: ownerRef(), revision: captured.revision, sitemapProviderId: use.sitemapProviderId, sitemapId: use.sitemapId, pageId: use.pageId, pathname: use.pathname, ...(overlay ? { draft: { generation: local.generation, values, clear } } : {}) });
      if (request !== sequence || scope.abortSignal.aborted) return;
      if (overlay && (draftInput !== recordJson(entry.value) || !value.draftRevision || !/^[a-f0-9]{64}$/.test(value.draftRevision) || value.draftRevision === captured.revision))
        throw new Error("Draft preview changed. Retry with the current fields.");
      if (value.identity.workspaceId !== workspaceId || value.identity.revision !== (overlay ? value.draftRevision : captured.revision) || value.identity.pathname !== use.pathname
        || value.identity.packId !== captured.pack.packId || value.identity.packVersion !== captured.pack.packVersion || value.identity.rendererId !== captured.renderer.id
        || value.identity.rendererVersion !== captured.renderer.version || value.identity.rendererDigest !== captured.renderer.digest
        || value.content.workspaceId !== captured.workspaceId || value.content.revision !== captured.revision
        || value.content.entry.providerId !== captured.entry.providerId || value.content.entry.modelId !== captured.entry.modelId || value.content.entry.recordId !== captured.entry.recordId
        || recordJson(value.content.record) !== recordJson(captured.record)) throw new Error("Saved preview identity differs from the selected Content context.");
      document.value = value;
    } catch (cause) { if (request === sequence && !scope.abortSignal.aborted) error.value = cause instanceof Error ? cause.message : "Saved page unavailable."; }
    finally { if (request === sequence && !scope.abortSignal.aborted) busy.value = false; }
  };
  const bindings = (shown: HostContentDocument) => shown.draftRevision ? shown.draftTargets ?? []
    : shown.content.uses.find(use => use.pathname === shown.identity.pathname)?.targets ?? [];
  scope.effect(() => {
    const shown = document.value;
    if (!shown || !current.value || !acknowledged || !matchesHostDocumentFrame(frame.current, shown, window.location.origin)) return;
    const selecting = !!shown.occurrences && markers.value && !!onField;
    frame.current?.contentWindow?.postMessage({
      protocol: "zudo-host-document-v1", frameId: shown.frameId, type: "mode", selecting,
    }, window.location.origin);
    if (!selecting || !onField) return;
    const elements = [...acknowledged.querySelectorAll<HTMLElement>("[data-composer-target]")];
    const cleanup: (() => void)[] = [];
    for (const element of elements) {
      const id = element.dataset.composerTarget;
      if (!id || elements.filter(other => other.dataset.composerTarget === id).length !== 1) continue;
      const matches = bindings(shown).filter(use => use.target.renderedNodeId === id);
      const targets = shown.targets.filter(target => target.renderedNodeId === id);
      const target = targets[0];
      if (targets.length !== 1 || !target || matches.some(({ target: use }) =>
        target.recordId !== use.recordId || target.providerId !== use.providerId || target.nodeId !== use.nodeId)) continue;
      const fields = new Map<string, string>();
      for (const { fieldId, fieldLabel } of matches) if (fieldId) fields.set(fieldId, fieldLabel);
      if (!fields.size) continue;
      const choose = (fieldId: string) => {
        if (fields.has(fieldId) && shown === document.value && current.value && markers.value && !invalid
          && control.isConnected && element.isConnected && element.dataset.composerTarget === id
          && acknowledged === frame.current?.contentDocument && matchesHostDocumentFrame(frame.current, shown, window.location.origin)) onField(fieldId);
      };
      let control: HTMLButtonElement | HTMLSelectElement;
      if (fields.size === 1) {
        const [fieldId, label] = [...fields][0]!;
        const button = acknowledged.createElement("button");
        button.type = "button";
        button.textContent = "Edit " + label;
        button.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          choose(fieldId);
        });
        control = button;
      } else {
        // A component root can expose several properties. Never infer a field from their order.
        const picker = acknowledged.createElement("select");
        picker.setAttribute("aria-label", "Edit field");
        const prompt = acknowledged.createElement("option");
        prompt.textContent = "Edit field…";
        prompt.value = "";
        prompt.disabled = true;
        picker.append(prompt);
        for (const [fieldId, label] of fields) {
          const option = acknowledged.createElement("option");
          option.value = fieldId;
          option.textContent = label;
          picker.append(option);
        }
        picker.selectedIndex = 0;
        picker.addEventListener("change", event => {
          event.stopPropagation();
          const selected = picker.value;
          picker.selectedIndex = 0;
          choose(selected);
        });
        control = picker;
      }
      control.style.cssText = "position:absolute;z-index:1;min-height:44px;max-width:100%;cursor:pointer";
      element.before(control);
      cleanup.push(() => control.remove());
    }
    return () => cleanup.forEach(remove => remove());
  });
  scope.effect(() => {
    const shown = document.value;
    if (!shown) return undefined;
    const message = (event: MessageEvent) => {
      const accepted = acceptHostDocumentMessage(event, frame.current?.contentWindow ?? null, window.location.origin, shown);
      if (accepted?.type === "ready" && !invalid && matchesHostDocumentFrame(frame.current, shown, window.location.origin)) { acknowledged = frame.current?.contentDocument ?? null; current.value = true; }
      else if (accepted?.type === "select" && shown.occurrences && current.value && markers.value && onField
        && acknowledged === frame.current?.contentDocument && matchesHostDocumentFrame(frame.current, shown, window.location.origin)) {
        const target = accepted.target;
        const matches = bindings(shown).filter(({ target: use }) => use.renderedNodeId === target.renderedNodeId
          && use.providerId === target.providerId && use.recordId === target.recordId && use.nodeId === target.nodeId);
        const nodes = [...(acknowledged?.querySelectorAll<HTMLElement>("[data-composer-target]") ?? [])]
          .filter(element => element.dataset.composerTarget === target.renderedNodeId);
        if (nodes.length === 1 && matches.length === 1 && matches[0]?.fieldId) onField(matches[0].fieldId);
      }
      else if (accepted?.type === "navigate" || accepted?.type === "leaving") { clear(); error.value = "Saved preview left the selected use. Refresh affected pages."; }
    };
    window.addEventListener("message", message); return () => window.removeEventListener("message", message);
  });
  scope.effect(() => {
    const captured = context.value, shown = document.value;
    selection.value = captured && shown ? String(captured.uses.findIndex((use) => use.pathname === shown.identity.pathname)) : "";
  });
  scope.effect(() => {
    if (!onHead) return;
    const shown = document.value;
    if (!shown || !current.value || !acknowledged || acknowledged !== frame.current?.contentDocument ||
      !matchesHostDocumentFrame(frame.current, shown, window.location.origin)) {
      onHead("", undefined, false, error.value ?? (busy.value || shown ? "Rendering metadata…" : "Metadata preview unavailable."));
      return;
    }
    const selector = 'title,meta[name="description"],meta[name="keywords"],meta[property="og:title"],meta[property="og:description"],meta[property="og:image"]';
    onHead([...acknowledged.head.querySelectorAll(selector)].map(node => node.outerHTML).join("\n"), acknowledged.head, !!shown.draftRevision);
  });
  let lastComparison: { draft: boolean } | null = null;
  scope.effect(() => {
    const request = comparison?.value;
    if (!request || lastComparison === request || !page || context.value?.uses.length !== 1 || invalid) return;
    lastComparison = request;
    if (!request.draft && document.value && !document.value.draftRevision) return;
    void choose("0", request.draft);
  });
  const excluded = computed(() => {
    const captured = context.value;
    return ["dirty", "saving", "error"].includes(saveStatus.value) || !captured || recordJson(captured.record) !== recordJson(entry.value);
  });
  const hasError = computed(() => error.value !== null);
  const status = computed(() => (busy.value ? "Reading saved Content…" : current.value ? (document.value?.draftRevision ? "Draft rendered" : "Saved snapshot rendered") : document.value ? "Waiting for the selected document…" : "Choose a captured affected page."));
  return <section aria-label="Saved affected-page preview" class="sg-content-inspector__pad sg-content-host-preview">
    {!page && <h3 class="sg-content-host-preview__heading">Saved page preview</h3>}
    {!page && <p class="sg-content-note">Select an affected page to compare its saved state with the current fields. This preview is not the activated release.</p>}
    <Show when={excluded}>{() => <p class="sg-content-note" role="note">{computed(() => document.value?.draftRevision ? "Showing current field edits." : "Unsaved edits are not included in the saved view.")}</p>}</Show>
    {!page && <p class="sg-content-note">Only bound pages are available. Other standalone Mapping fragments are unsupported.</p>}
    <div class="sg-content-host-preview__bar">
      <Button size="sm" disabled={busy} on:click={() => void refresh()}>{page ? "Refresh preview" : "Refresh affected pages"}</Button>
      <p class={computed(() => (current.value && !busy.value ? "cms-status cms-status--ok sg-content-host-preview__status" : "cms-status sg-content-host-preview__status"))} role="status">{status}</p>
    </div>
    <Show when={hasError}>{() => <p class="sg-content-note" role="alert">{computed(() => error.value ?? "")}</p>}</Show>
    <Rebuild value={context}>{(captured) => captured ? <>
      {!page && <><p class="sg-content-note">{captured.entry.providerId} / {captured.entry.modelId} / {captured.entry.recordId}</p>
      <p class="sg-content-note">Compiled bound uses only. Host-only metadata dependencies are not inferred.</p></>}
      {!captured.uses.length ? <p class="sg-content-note">No saved page has a proven compiled binding to this entry.</p> : page && captured.uses.length === 1 ? null : <Field label="Saved affected page" class="sg-content-host-preview__field">{(field: FieldControl) => <Select field={field} size="sm" class="sg-content-host-preview__select" aria-label="Saved affected page" disabled={busy} modelValue={selection} on:change={(event: Event) => void choose((event.currentTarget as HTMLSelectElement).value)}>
        <option value="">Choose a saved affected page</option>{captured.uses.map((use, index) => <option value={String(index)}>{`${use.title} · ${use.pathname} · ${use.sitemapProviderId}/${use.sitemapId}/${use.pageId}`}</option>)}
      </Select>}</Field>}
      {!page && <><Button disabled={computed(() => busy.value || selection.value === "")} on:click={() => void choose(selection.value)}>Show saved</Button>
      <Button disabled={computed(() => busy.value || selection.value === "" || !excluded.value)} on:click={() => void choose(selection.value, true)}>Preview draft</Button></>}
      <Rebuild value={document}>{(shown) => shown ? <>{!page && <>{shown.draftRevision && !shown.draftTargets?.length
        ? <p role="note">This draft has no compiled binding to the entry on this page.</p>
        : <ul class="sg-content-diagnostics" aria-label={shown.draftRevision ? "Draft Content affected targets" : "Saved Content affected targets"}>{(shown.draftRevision ? shown.draftTargets ?? [] : captured.uses.find((use) => use.pathname === shown.identity.pathname)?.targets ?? []).map((use) => <li>{use.fieldLabel} → {use.target.providerId}/{use.target.recordId}/{use.target.nodeId}.{use.prop}</li>)}</ul>}<p class="sg-content-note">Captured revision: <code>{shown.identity.revision}</code></p></>}
        <PreviewViewport device={device} markers={shown.occurrences && onField ? markers : undefined}>
        <iframe class="sg-content-host-preview-frame" ref={frame} title={shown.draftRevision ? "Draft Content affected page" : "Saved Content affected page"} sandbox="allow-scripts allow-same-origin" src={shown.documentUrl} on:load={() => {
        if (acknowledged !== frame.current?.contentDocument || !matchesHostDocumentFrame(frame.current, shown, window.location.origin)) { acknowledged = null; current.value = false; }
      }} /></PreviewViewport></> : null}</Rebuild>
    </> : null}</Rebuild>
  </section>;
}

const widths = { Desktop: 1152, Tablet: 820, Mobile: 390 } as const;

function PreviewViewport({ device, children, markers }: { markers?: ReturnType<typeof signal<boolean>>; device: ReturnType<typeof signal<string>>; children: Child }): Child {
  const panel: Ref<HTMLDialogElement> = { current: null };
  const full = signal(false);
  let opener: HTMLElement | null = null;
  const toggle = () => {
    const dialog = panel.current;
    if (!dialog) return;
    if (full.value) {
      dialog.close();
      dialog.show();
      full.value = false;
      opener?.focus();
    } else {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.close();
      dialog.showModal();
      full.value = true;
    }
  };
  const stage: Ref<HTMLDivElement> = { current: null };
  const size = signal({ width: 0, height: 0 });
  getScope().effect(() => {
    const element = stage.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const update = () => { size.value = { width: element.clientWidth, height: element.clientHeight }; };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  });
  const dimensions = computed(() => {
    const { width, height } = size.value;
    const target = device.value === "Mobile" ? widths.Mobile : device.value === "Tablet" ? widths.Tablet : Math.max(full.value ? 320 : widths.Desktop, width);
    const scale = width ? Math.min(1, width / target) : 1;
    return { width: target + "px", height: Math.ceil(height / scale) + "px", transform: "scale(" + scale + ")" };
  });
  return <dialog open ref={panel} class="sg-content-host-inspection" aria-label="Page inspection"
    on:cancel={(event: Event) => { event.preventDefault(); if (full.value) toggle(); }}>
    <div role="group" aria-label="Preview device" class="sg-content-host-devices">
      {Object.keys(widths).map(name => <Button aria-pressed={computed(() => device.value === name)} on:click={() => { device.value = name; }}>{name}</Button>)}
      {markers ? <Button aria-pressed={markers} on:click={() => { markers.value = !markers.value; }}>Editable fields</Button> : null}
      <Button on:click={toggle}>{computed(() => full.value ? "Close inspection" : "Full inspection")}</Button>
    </div>
    <div ref={stage} class="sg-content-host-stage">
      <div class="sg-content-host-viewport" style={dimensions}>{children}</div>
    </div>
  </dialog>;
}
