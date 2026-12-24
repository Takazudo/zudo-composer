import { parser } from "@lezer/markdown";
import { z } from "zod";
import { isValueValidForField } from "../content/model/validate";
import type { ContentValueSchema } from "../content/model/types";
import { canonicalSerialize } from "./canonical";
import { HostedContentError } from "./types";
import type { HostedCommand, HostedFieldPermission, HostedPolicy, JsonValue } from "./types";

const token = z.string().min(1).max(256);
const ref = z.object({ providerId: token, modelId: token, recordId: token }).strict();
const expected = z.object({ draftRevision: token, baseline: z.object({ gitSha: token, contentDigest: token }).strict(), definition: token }).strict();
const json: z.ZodType<JsonValue> = z.lazy(() => z.union([z.null(), z.boolean(), z.number().finite(), z.string().max(100_000), z.array(json).max(1_000), z.record(z.string().min(1).max(256), json)]));
const values = z.record(token, json);
const base = { operationKey: token, expected };
const commandSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("set-fields"), entry: ref, values, clear: z.array(token).max(200) }).strict(),
  z.object({ ...base, kind: z.literal("create-entry"), collectionId: token, values, before: ref.nullable() }).strict(),
  z.object({ ...base, kind: z.literal("add-entry"), collectionId: token, entry: ref, before: ref.nullable() }).strict(),
  z.object({ ...base, kind: z.literal("reorder"), collectionId: token, entries: z.array(ref).max(1_000) }).strict(),
  z.object({ ...base, kind: z.literal("capture-snapshot") }).strict(),
  z.object({ ...base, kind: z.literal("begin-publication"), snapshotId: token }).strict(),
  z.object({ ...base, kind: z.literal("restore-revision"), entry: ref, revisionId: token }).strict(),
  z.object({ ...base, kind: z.literal("unpublish-entry"), entry: ref }).strict(),
  z.object({ ...base, kind: z.literal("remove-entry"), entry: ref }).strict(),
  z.object({ ...base, kind: z.literal("publish-entry"), entry: ref }).strict(),
]);
const pageSchema = { cursor: token.optional(), limit: z.number().int().min(1).max(100).optional() };
const perspective = z.enum(["working", "published"]);
const target = z.union([z.object({ revisionId: token }).strict(), z.object({ perspective }).strict()]);
const querySchemas = {
  entries: z.object({ perspective, providerId: token, modelId: token, ...pageSchema }).strict(),
  entry: z.object({ perspective, entry: ref }).strict(),
  revisions: z.object({ entry: ref, ...pageSchema }).strict(),
  revision: token,
  compare: z.object({ entry: ref, from: target, to: target }).strict(),
  preview: z.object({ entry: ref, values, clear: z.array(token).max(200), expected }).strict(),
};
/** Editorial reads are validated like commands, so every entry point shares one shape. */
export function parseHostedQuery<K extends keyof typeof querySchemas>(kind: K, request: unknown): z.infer<(typeof querySchemas)[K]> {
  const parsed = querySchemas[kind].safeParse(request);
  if (!parsed.success) throw new HostedContentError("invalid-request", "Malformed hosted query.");
  return parsed.data as z.infer<(typeof querySchemas)[K]>;
}

export function parseHostedCommand(request: unknown): HostedCommand {
  // Bound recursion before entering recursive validators; direct service callers need this too.
  let count = 0, bytes = 0;
  const stack = [{ value: request, depth: 0 }];
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (++count > 20_000 || depth > 24) throw new HostedContentError("invalid-request", "Request exceeds structural limits.");
    if (typeof value === "string") bytes += value.length;
    if (bytes > 1_000_000) throw new HostedContentError("invalid-request", "Request exceeds size limit.");
    if (value && typeof value === "object") {
      if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new HostedContentError("invalid-request", "Request must contain plain JSON.");
      for (const [key, child] of Object.entries(value)) {
        if (["__proto__", "constructor", "prototype"].includes(key)) throw new HostedContentError("invalid-request", "Unsafe value key.");
        stack.push({ value: child, depth: depth + 1 });
      }
    }
  }
  const parsed = commandSchema.safeParse(request);
  if (!parsed.success) throw new HostedContentError("invalid-request", "Malformed hosted command.");
  const command = parsed.data;
  if (command.kind === "set-fields" && (new Set(command.clear).size !== command.clear.length || command.clear.some(id => Object.hasOwn(command.values, id)))) throw new HostedContentError("invalid-request", "Fields may be named only once.");
  return parsed.data;
}

export const sameValue = (left: unknown, right: unknown): boolean => left === undefined || right === undefined ? left === right : canonicalSerialize(left) === canonicalSerialize(right);
function forbidden(path: string): never { throw new HostedContentError("forbidden", `Field ${path} is protected.`); }
function invalid(path: string, message: string): never { throw new HostedContentError("invalid-value", `${path}: ${message}`); }

export function assertSafeUrl(value: string): void {
  if (value.length === 0 || value.charCodeAt(0) <= 32 || Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 || character === "\\") || value.startsWith("//") || !/^(?:https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(value)) throw new HostedContentError("invalid-value", "URL must use an approved non-executable scheme or a site-relative path.");
}

function decodeDestination(raw: string): string {
  let decoded = raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1) : raw;
  decoded = decoded.replace(/&#(?:x([\da-f]+)|(\d+));?/gi, (_, hex: string, decimal: string) => String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(hex || decimal, hex ? 16 : 10))));
  decoded = decoded.replace(/&colon;/gi, ":").replace(/&(?:tab|newline);/gi, "").replace(/\\([\s\S])/g, "$1");
  try { decoded = decodeURIComponent(decoded); } catch { /* A malformed escape stays literal and is still checked. */ }
  return decoded;
}
const markupNodes = new Set(["HTMLBlock", "HTMLTag", "CommentBlock", "Comment", "ProcessingInstructionBlock", "ProcessingInstruction", "Image"]);
const unsafeMarkdown = (): never => { throw new HostedContentError("invalid-value", "Markdown contains source, HTML, an image or an unsafe URL; use approved asset fields."); };

/** Hosted Markdown is CommonMark prose, never MDX: hosts must render it as Markdown text, so braces stay literal. */
export function assertSafeMarkdown(value: string): void {
  parser.parse(value).iterate({ enter(node) {
    // Raw HTML/JSX and images bypass the approved asset contract.
    if (markupNodes.has(node.name)) unsafeMarkdown();
    if (node.name === "URL") assertSafeUrl(decodeDestination(value.slice(node.from, node.to)));
    // MDX ESM is a top-level paragraph; ordinary prose such as "Import duties apply" stays valid.
    if (node.name === "Paragraph" && node.node.parent?.name === "Document" && /^(?:import|export)\s+(?:[\w$*{},\s]+\s+from\s+["']|["']|(?:const|let|var|function|class|default)\b)/.test(value.slice(node.from, node.to))) unsafeMarkdown();
  } });
}

/** Compare actual stored values, including protected descendants, before applying replacement. */
export function assertFieldChange(schema: ContentValueSchema, permission: HostedFieldPermission | undefined, previous: JsonValue | undefined, next: JsonValue | undefined, policy: HostedPolicy, path: string, validateMarkdown?: (value: string) => void): void {
  if (sameValue(previous, next)) return;
  if (!permission) forbidden(path);
  if (schema.kind === "slug" || schema.kind === "reference" || schema.kind === "reference-list") forbidden(path);
  if (next === undefined) {
    if (!permission.clear) forbidden(path);
    // Clearing a container must not erase protected descendants.
    if (schema.kind === "object") for (const field of schema.fields) assertFieldChange(field, permission.children?.find(item => item.fieldId === field.id), (previous as Record<string, JsonValue> | undefined)?.[field.id], undefined, policy, `${path}.${field.id}`, validateMarkdown);
    else if (schema.kind === "list" || schema.kind === "asset-use") forbidden(path);
    return;
  }
  if (!isValueValidForField(schema, next)) invalid(path, "Value does not match the Content schema.");
  if (typeof next === "string" && permission.maxLength !== undefined && next.length > permission.maxLength) invalid(path, "Value exceeds the configured length.");
  if (schema.kind === "object") {
    const before = (previous ?? {}) as Record<string, JsonValue>, after = next as Record<string, JsonValue>;
    for (const field of schema.fields) assertFieldChange(field, permission.children?.find(item => item.fieldId === field.id) ?? (permission.replace ? { fieldId: field.id, replace: true, clear: permission.clear } : undefined), before[field.id], after[field.id], policy, `${path}.${field.id}`, validateMarkdown);
    return;
  }
  if (schema.kind === "list") {
    const before = (previous ?? []) as JsonValue[], after = next as JsonValue[];
    if (after.length > before.length && !permission.listAdd || after.length < before.length && !permission.listRemove) forbidden(path);
    if (permission.maxLength !== undefined && after.length > permission.maxLength) invalid(path, "List exceeds the configured length.");
    if (after.length !== before.length) {
      // Without stable item identities only an explicitly replaceable complete subtree may change shape.
      if (!permission.replace || containsProtected(schema.item)) forbidden(path);
    }
    const sortedBefore = before.map(canonicalSerialize).sort(), sortedAfter = after.map(canonicalSerialize).sort();
    if (sameValue(sortedBefore, sortedAfter) && !permission.listReorder) forbidden(path);
    // On a list maxLength limits cardinality, not the character count of each item.
    // Explicit object child permissions retain their own bounds when visited below.
    for (let index = 0; index < Math.max(before.length, after.length); index++) assertFieldChange(schema.item, { ...permission, maxLength: undefined, clear: permission.listRemove }, before[index], after[index], policy, `${path}[${index}]`, validateMarkdown);
    return;
  }
  if (schema.kind === "asset-use") {
    const before = previous as Record<string, JsonValue> | undefined, after = next as Record<string, JsonValue>;
    const asset = after.asset as { providerId: string; assetId: string };
    if (!policy.assets.some(item => item.providerId === asset.providerId && item.assetId === asset.assetId)) forbidden(path);
    if (!sameValue(before?.asset, after.asset) && !permission.assetSelect) forbidden(path);
    if (before && before.kind !== after.kind) forbidden(path);
    for (const key of Object.keys(after)) if (key !== "kind" && key !== "asset" && !sameValue(before?.[key], after[key]) && !permission.assetDescription?.includes(key)) forbidden(`${path}.${key}`);
    return;
  }
  if (!permission.replace) forbidden(path);
  // Content permits an empty URL as a type-valid incomplete draft; approved asset URLs do not.
  if (schema.kind === "url" && next !== "") assertSafeUrl(next as string);
  if (schema.kind === "markdown") { assertSafeMarkdown(next as string); validateMarkdown?.(next as string); }
}
function containsProtected(schema: ContentValueSchema): boolean {
  return ["slug", "reference", "reference-list", "asset-use"].includes(schema.kind) || schema.kind === "object" && schema.fields.some(containsProtected) || schema.kind === "list" && containsProtected(schema.item);
}
