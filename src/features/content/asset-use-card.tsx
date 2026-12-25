import { computed, getScope, Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { formatIntent } from "../../app/route-intents";
import { LineIcon } from "../../components/icons/line-icon";
import { externalDraft, keyedBy } from "../../components/reactive";
import { Rebuild } from "../../components/rebuild";
import { Button, Field, Input, Switch, Textarea } from "../../components/ui";
import type { ContentAssetRef, ContentAssetUse } from "../../content";
import { fileTypeLabel, formatBytes, formatPixelSize } from "../assets/assets-format";
import type { ContentAssetCatalogItem } from "./field-services";
import type { ValueControlContext } from "./value-control";
import "./asset-use-card.css";

export interface ContentAssetPickerRequest {
  kind: ContentAssetUse["kind"];
  current?: ContentAssetRef;
  intent?: "upload";
  /** What the file is for, when the picker should say more than its kind. */
  title?: string;
  /** Offered before the files: go back to what the site shows by itself. */
  siteDefault?: { readonly name: string; readonly chosen: boolean; readonly cover: () => Child; onSelect(): void };
  onSelect(value: ContentAssetUse): void;
  onClose(): void;
}
export type ContentAssetPickerRenderer = (request: ContentAssetPickerRequest) => Child;

export interface AssetUseCardProps {
  kind: ContentAssetUse["kind"];
  value: ReadonlySignal<JsonValue | undefined>;
  context: ValueControlContext;
  onChange(value: JsonValue | undefined): void;
}

const asUse = (value: JsonValue | undefined) => (value && typeof value === "object" && !Array.isArray(value) ? value as unknown as ContentAssetUse : null);

/** The chosen file with what this place says about it. The host supplies the picker. */
export function AssetUseCard({ kind, value, context, onChange }: AssetUseCardProps): Child {
  const scope = getScope();
  const { services, renderAssetPicker, upload } = context;
  const assets = signal<readonly ContentAssetCatalogItem[]>([]);
  const loading = signal(true);
  const error = signal<string | null>(null);
  const picker = signal<{ intent?: "upload" } | null>(null);
  const pixels = signal<{ url: string; width: number; height: number } | null>(null);
  const unreadable = signal<string | null>(null);
  const use = computed(() => asUse(value.value));
  const assetKey = computed(() => { const current = use.value?.asset; return current ? JSON.stringify([current.providerId, current.assetId, current.versionId ?? ""]) : ""; });

  // Reload after the picker closes: it may have uploaded or replaced a file.
  // A rerun that changes neither the open picker nor the asset starts no read.
  let loadedFor: string | null = null;
  let load = 0;
  scope.effect(() => {
    const key = assetKey.value;
    if (picker.value) { loadedFor = null; load += 1; return; }
    if (key === loadedFor) return;
    loadedFor = key;
    const token = ++load;
    const live = () => token === load && !scope.abortSignal.aborted;
    loading.value = true;
    error.value = null;
    void services.assetAssets(use.value?.asset).then((items) => {
      if (live()) { assets.value = items; loading.value = false; }
    }, (cause: unknown) => {
      if (live()) { assets.value = []; loading.value = false; error.value = cause instanceof Error ? cause.message : "Files are unavailable."; }
    });
  });

  const asset = computed(() => {
    const current = use.value?.asset;
    return current ? assets.value.find((item) => item.providerId === current.providerId && item.assetId === current.assetId && (!current.versionId || item.versionId === current.versionId)) : undefined;
  });
  const noun = kind === "image" ? "image" : "file";
  const chosen = computed(() => use.value !== null);
  const found = computed(() => asset.value !== undefined);
  const trashed = computed(() => asset.value?.state === "trash");
  const warning = computed(() => chosen.value && (trashed.value || (!found.value && !loading.value)));
  const facts = computed(() => {
    const item = asset.value;
    if (!item) return loading.value ? "" : use.value?.asset.assetId ?? "";
    const known = pixels.value?.url === item.url && unreadable.value !== item.url ? ` · ${formatPixelSize(pixels.value)}` : "";
    return `${fileTypeLabel(item.mimeType, item.fileName)} · ${formatBytes(item.byteLength)}${known}`;
  });
  const update = (patch: object) => { const current = use.value; if (current) onChange({ ...current, ...patch } as unknown as JsonValue); };
  const copy = async () => {
    try { await navigator.clipboard?.writeText(asset.value?.authoringUrl ?? ""); }
    catch { /* Clipboard access can be blocked by the browser. */ }
  };
  const choose = (intent?: "upload") => { picker.value = intent ? { intent } : {}; };
  const canUpload = upload === true;

  const thumbnail = keyedBy(() => ({ asset: asset.value, pending: loading.value, unreadable: unreadable.value === asset.value?.url }),
    (current) => JSON.stringify([current.asset?.url, current.asset?.fileName, current.pending, current.unreadable]));

  return <div class="cms-file-use">
    <Show when={chosen} fallback={() => (
      <div class="cms-file-use__empty">
        <LineIcon name={kind === "image" ? "image" : "file"} size={22} />
        <p>{`No ${noun} chosen`}</p>
        {renderAssetPicker ? <div>
          <Button size="sm" on:click={() => choose()}><LineIcon name="folder-open" size={15} />{`Choose ${noun}`}</Button>
          {canUpload ? <Button size="sm" on:click={() => choose("upload")}><LineIcon name="upload" size={15} />Upload</Button> : null}
        </div> : null}
      </div>
    )}>{() => <>
      <div class="cms-file-use__card" data-warning={computed(() => warning.value || undefined)} aria-busy={computed(() => loading.value || undefined)}>
        <Rebuild value={thumbnail}>{({ asset: item, pending, unreadable: failed }) => (
          <div class="cms-file-use__thumb">{
            item && item.mimeType.startsWith("image/") && !failed ? <img src={item.url} alt="" on:error={() => { unreadable.value = item.url; }} on:load={(event) => {
              const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
              if (width > 0 && height > 0) pixels.value = { url: item.url, width, height };
            }} />
              : <LineIcon name={item || pending ? kind === "image" ? "image" : "file" : "circle-alert"} size={20} />
          }</div>
        )}</Rebuild>
        <div class="cms-file-use__name">
          <b title={computed(() => asset.value?.fileName ?? "")}>{computed(() => asset.value?.fileName ?? (loading.value ? "Loading…" : `This ${noun} is missing`))}</b>
          <span>{facts}</span>
        </div>
        {renderAssetPicker ? <Button size="sm" on:click={() => choose()}>{`Choose ${noun}`}</Button> : null}
      </div>
      <Show when={trashed}>{() => <p class="cms-file-use__warning"><LineIcon name="circle-alert" size={15} />{`This ${noun} is in the Trash. Choose another one or restore it in Assets.`}</p>}</Show>
      <div class="cms-file-use__links">
        <Show when={found}>{() => <>
          <a class="cms-act cms-text-link" href={computed(() => { const item = asset.value; return item ? formatIntent({ route: "assets", providerId: item.providerId, assetId: item.assetId }) : null; })}><LineIcon name="external-link" size={14} />Open in Assets</a>
          <button type="button" class="cms-text-link" on:click={() => void copy()}><LineIcon name="copy" size={14} />Copy address</button>
        </>}</Show>
        <button type="button" class="cms-text-link cms-text-link--danger" on:click={() => onChange(undefined)}><LineIcon name="x" size={14} />{`Remove ${noun}`}</button>
      </div>
      <UseText kind={kind} use={use} update={update} />
    </>}</Show>
    <Show when={computed(() => error.value !== null)}>{() => <p class="cms-file-use__warning" role="alert"><LineIcon name="circle-alert" size={15} />{computed(() => error.value ?? "")}</p>}</Show>
    <Show when={computed(() => picker.value !== null && renderAssetPicker !== undefined)}>{() => {
      const intent = picker.value?.intent;
      return renderAssetPicker!({
        kind, current: use.value?.asset, ...(intent ? { intent } : {}),
        onSelect: (next) => {
          const current = use.value;
          onChange((current ? { ...current, asset: next.asset } : next) as unknown as JsonValue);
          picker.value = null;
        },
        onClose: () => { picker.value = null; },
      });
    }}</Show>
  </div>;
}

/** What this place says about the file; the same file can say something else elsewhere. */
function UseText({ kind, use, update }: { kind: ContentAssetUse["kind"]; use: ReadonlySignal<ContentAssetUse | null>; update(patch: object): void }): Child {
  const part = (name: string) => computed(() => (use.value as unknown as Record<string, unknown> | null)?.[name]);
  const words = (label: string, name: string, multiline = false) => <UseWords label={label} value={part(name)} multiline={multiline} onInput={(next) => update({ [name]: next })} />;
  const flag = (label: string, name: string, patch: (on: boolean) => object = (on) => ({ [name]: on })) =>
    <Switch label={label} checked={computed(() => part(name).value === true)} onCheckedChange={(on) => update(patch(on))} />;
  const decorative = computed(() => part("decorative").value === true);
  switch (kind) {
    case "image": return <div class="cms-file-use__text">
      <UseWords label="Alt text" value={part("alt")} disabled={decorative} onInput={(alt) => update({ alt })}
        error={computed(() => (use.value && !decorative.value && !String(part("alt").value ?? "").trim() ? "Add alt text or mark the image decorative" : null))} />
      {flag("Decorative image", "decorative", (on) => ({ decorative: on, ...(on ? { alt: "" } : {}) }))}
      {words("Image caption", "caption")}
    </div>;
    case "download": return <div class="cms-file-use__text">{words("Download label", "label")}{flag("Show file size", "showSize")}{flag("Show file type", "showType")}</div>;
    case "link": return <div class="cms-file-use__text">{words("Link label", "label")}</div>;
    case "card": return <div class="cms-file-use__text">{words("Card title", "title")}{words("Card description", "description", true)}</div>;
  }
}

function UseWords({ label, value, multiline = false, disabled, error, onInput }: { label: string; value: ReadonlySignal<unknown>; multiline?: boolean; disabled?: ReadonlySignal<boolean>; error?: ReadonlySignal<string | null>; onInput(next: string): void }): Child {
  const draft = externalDraft(getScope(), computed(() => (typeof value.value === "string" ? value.value : "")));
  return <Field label={label} error={error}>{(control) => multiline
    ? <Textarea field={control} rows={3} modelValue={draft} on:input={(event) => onInput(event.currentTarget.value)} />
    : <Input field={control} disabled={disabled} modelValue={draft} on:input={(event) => onInput(event.currentTarget.value)} />}</Field>;
}
