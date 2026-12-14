import { ASSET_PROVIDERS } from "../../src/assets/library/types";
import { validateAssetVersionPin, validateAssetVersionRef, type AssetSnapshot, type AssetVersionRef } from "../../src/assets/model";
import { isContentAssetUse } from "../../src/content/model";

export const imageSchema = {
  type: "object", additionalProperties: false, required: ["asset"],
  properties: {
    asset: { type: "object", additionalProperties: false, required: ["providerId", "assetId", "versionId"],
      properties: { providerId: { type: "string" }, assetId: { type: "string" }, versionId: { type: "string", pattern: "^[a-f0-9]{64}$" } } },
    alt: { type: "string", maxLength: 2000 },
  },
};

export function imagePin(snapshot: AssetSnapshot, ref: unknown) {
  if (!validateAssetVersionRef(ref) || ref.providerId !== ASSET_PROVIDERS.files.id) return;
  const row = snapshot.records.find(item => item.id === ref.assetId)?.document;
  if (!row || row.id !== ref.assetId || row.state !== "active") return;
  const version = row.versions.find(item => item.id === ref.versionId);
  if (!version || !version.mimeType.startsWith("image/")) return;
  const { checksum, byteLength, mimeType, url } = version;
  const pin = { ...ref, checksum, byteLength, mimeType, url };
  if (!validateAssetVersionPin(pin, ref)) return;
  return { pin, selectable: row.currentVersionId === ref.versionId };
}

export function visibleImage(value: unknown, allowed: (ref: AssetVersionRef) => boolean) {
  if (value === undefined) return null;
  if (!isContentAssetUse(value) || value.kind !== "image" || !validateAssetVersionRef(value.asset) ||
      !allowed(value.asset) || value.alt.length > 2000) return { state: "withheld" } as const;
  return { asset: value.asset, alt: value.alt };
}

export function replaceImage(snapshot: AssetSnapshot, value: unknown, change: unknown, permits: (ref: AssetVersionRef) => boolean) {
  const allowed = (ref: AssetVersionRef) => !!imagePin(snapshot, ref) && permits(structuredClone(ref)) === true;
  const current = visibleImage(value, allowed);
  if ((current && "state" in current) || !change || typeof change !== "object" || !("asset" in change) ||
      Object.keys(change).some(key => key !== "asset" && key !== "alt") ||
      !validateAssetVersionRef(change.asset) || !allowed(change.asset) || !imagePin(snapshot, change.asset)?.selectable)
    throw new Error("Review image access denied.");
  const previous = isContentAssetUse(value) && value.kind === "image" ? value : { kind: "image" as const, decorative: false, caption: "", alt: "" };
  const alt = "alt" in change ? change.alt : previous.alt;
  if (typeof alt !== "string" || alt.length > 2000 || (previous.decorative && alt !== "")) throw new Error("Invalid alternative text.");
  return { ...previous, asset: { ...change.asset }, alt };
}
