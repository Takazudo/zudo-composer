import { prepareMetadataEdit } from "../metadata.mjs";
import { z } from "zod";
import { readSession } from "./read.mjs";
import { proposals } from "./proposals.mjs";
import { prepareImage } from "./stage-image.mjs";
import catalog from "./draft-tools.json" with { type: "json" };

const tools = new Map(catalog.tools.map(tool => [tool.name, {
  input: z.fromJSONSchema(tool.inputSchema), output: z.fromJSONSchema(tool.outputSchema),
}]));
const recovery = new Map(Object.entries({
  validation: "correct_input", too_large: "correct_input", not_found: "reread", stale_source: "reread",
  conflict: "reread", expired: "stop", unsupported: "stop", key_reused: "stop", access_denied: "reauthorize",
  commit_uncertain: "check_receipt",
}));
const fail = code => ({ ok: false, error: { code, recovery: recovery.get(code), message: "Proposal unavailable. Check scope and revision." } });
const impact = { coverage: "unknown", locations: [], issues: [] };
const diagnostic = error => `${error?.name ?? "Error"}: ${String(error?.message ?? error).split("\n")[0].replace(/(?:[A-Za-z]:)?[\\/][^\s"'`]*[\\/][^\s"'`]*/g, "<path>").slice(0, 200)}`;

const sameModel = (a, b) => a.providerId === b.providerId && a.modelId === b.modelId;
const sameEntry = (a, b) => sameModel(a, b) && a.recordId === b.recordId;
const lookup = (data, ref) => data.entries.find(row => sameEntry(row.record.entry, ref));

function versionAllowed(data, ref, select = false) {
  return data.assets.some(row => row.kind === "managed" && (!select || row.selectable === true) &&
    row.asset.providerId === ref?.providerId && row.asset.assetId === ref.assetId && row.asset.versionId === ref.versionId);
}

function verifyImages(data, changes) {
  for (const { diff, image, expectedEntryGeneration } of Object.values(changes)) {
    if (!image) continue;
    const row = lookup(data, diff.entry);
    const current = row?.values[diff.fieldId];
    if (data.preset !== "project-authoring" || !row?.fields.some(f => f.fieldId === diff.fieldId && f.editable && f.kind === "asset-use") ||
        current?.state || (current && !versionAllowed(data, current.asset)) ||
        (diff.before && !versionAllowed(data, diff.before.asset)) || !versionAllowed(data, diff.after.asset, true))
      throw new Error("access_denied");
    if (row.record.generation !== expectedEntryGeneration) throw new Error("stale_source");
  }
}

function metadataUpdate(data, change, policy) {
  const page = data.pages.find(row => row.page.path === change.path);
  const metadata = page?.metadata;
  if (!metadata || metadata.templateId !== change.templateId ||
    !Object.keys(change.values).every(key => metadata.editable.includes(key))) throw new Error("access_denied");
  const row = lookup(data, metadata.owner);
  const binding = policy.metadata?.(change.path, data.revision);
  if (!row || !binding || binding.templateId !== metadata.templateId || !sameEntry(binding.owner, metadata.owner) ||
    (binding.policy.title.suffix ?? "") !== metadata.titleSuffix) throw new Error("stale_source");
  const edits = Object.entries(change.values).map(([input, value]) => ({ input, value }));
  let prepared;
  try {
    const imageId = binding.policy.social?.image;
    const native = data.preset === "project-authoring" && row.fields.some(f => f.fieldId === imageId && f.kind === "asset-use");
    const current = native && row.values[imageId];
    if (current?.state) throw new Error("Unavailable");
    const record = native ? { values: { ...row.values, [imageId]: current?.asset } } : row;
    prepared = prepareMetadataEdit(binding.policy, record, binding.assets, edits);
    if (native && Object.hasOwn(prepared.values, imageId)) prepared.values[imageId] = { asset: prepared.values[imageId] };
  }
  catch { throw new Error("validation"); }
  return { kind: "entry.update", entry: metadata.owner, expectedEntryGeneration: row.record.generation,
    fields: Object.entries(prepared.values).map(([fieldId, value]) => ({ fieldId, value, op: "set" })) };
}

function patch(data, input, policy) {
  return overlay => {
    const changes = globalThis.structuredClone(overlay.changes);
    const creations = globalThis.structuredClone(overlay.creations ?? []);
    const created = [];
    const seen = new Set();
    for (const raw of input.changes) {
      const change = raw.kind === "metadata.update" ? metadataUpdate(data, raw, policy) : raw;
      const creating = change.kind === "entry.create";
      let entry, row, fields;
      if (creating) {
        const model = data.models.find(item => sameModel(item.model, change.model));
        if (!model?.canCreate || model.cardinality !== "list") throw new Error("access_denied");
        if (model.fields.some(field => field.required && !Object.hasOwn(change.values, field.fieldId))) throw new Error("validation");
        const recordId = policy.proposeId?.(change, data.revision, globalThis.structuredClone(creations));
        if (typeof recordId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(recordId)) throw new Error("access_denied");
        entry = { ...change.model, recordId };
        if (lookup(data, entry) || creations.some(item => sameEntry(item.entry, entry))) throw new Error("conflict");
        creations.push({ entry, collectionId: change.collectionId, before: change.before });
        created.push(entry);
        row = { fields: model.fields, values: {} };
        fields = Object.entries(change.values).map(([fieldId, value]) => ({ fieldId, value, op: "create" }));
      } else {
        entry = change.entry;
        row = lookup(data, entry);
        if (!row) throw new Error("access_denied");
        if (row.record.generation !== change.expectedEntryGeneration) throw new Error("conflict");
        fields = change.fields;
      }
      for (const field of fields) {
        const { fieldId } = field;
        const descriptor = row.fields.find(item => item.fieldId === fieldId);
        if (!descriptor?.editable || field.valuePath?.length) throw new Error("access_denied");
        const id = JSON.stringify([entry.providerId, entry.modelId, entry.recordId, fieldId]);
        if (seen.has(id) || seen.size >= 20) throw new Error("validation");
        seen.add(id);
        if (field.op === "clear" ? descriptor.required : !z.fromJSONSchema(descriptor.schema).safeParse(field.value).success)
          throw new Error("validation");
        const before = Object.hasOwn(row.values, fieldId) ? row.values[fieldId] : null;
        const image = descriptor.kind === "asset-use" && data.preset === "project-authoring";
        if (image && (field.op !== "set" || before?.state || !versionAllowed(data, field.value.asset, true))) throw new Error("access_denied");
        const after = image ? { asset: field.value.asset, alt: field.value.alt ?? before?.alt ?? "" } : field.value;
        const diff = { entry, fieldId, before, after: field.op === "clear" ? null : after, kind: field.op };
        changes[id] = { diff, expectedEntryGeneration: change.expectedEntryGeneration, ...(image && { image }) };
      }
    }
    verifyImages(data, changes);
    if (Object.keys(changes).length > 20 || Buffer.byteLength(JSON.stringify(changes)) > 128 * 1024) throw new Error("too_large");
    return { overlay: { ...overlay, changes, creations }, created };
  };
}

export async function draftSession(host) {
  const initial = globalThis.structuredClone(await host.authorize());
  const origin = new URL(initial.previewOrigin);
  if (origin.protocol !== "http:" || origin.origin !== initial.previewOrigin ||
      !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) throw new Error("access_denied");
  const valid = grant => grant?.profile === "draft" && grant.active === true &&
    ["principal", "workspaceId", "grantId", "permissionRevision", "previewOrigin", "preset"].every(k => grant[k] === initial[k]) &&
    (grant.expiresAt === null || Date.parse(grant.expiresAt) > Date.now());
  const check = () => valid(initial) && valid(host.drafts.current());
  if (!valid(initial) || !check()) throw new Error("access_denied");
  const available = { tools: catalog.tools.filter(tool => (host.drafts.decode || tool.name !== "composer_draft_asset_upload") &&
    (initial.preset !== "project-authoring" || host.preview || tool.name !== "composer_preview")) };
  const reader = await readSession({
    authorize: async () => valid(await host.authorize()) && check() ? { ...initial, profile: "read" } : null,
    read: () => host.read(initial), preview: host.preview, previewSchema: tools.get("composer_preview"),
    async draftPreview(grant, args, data) {
      const load = projection => {
        const body = store.preview(args.source.draftId);
        if (body.review || body.generation !== args.source.generation || body.baseRevision !== data.revision ||
            body.overlay.images?.length || body.overlay.creations?.length) throw new Error("stale_source");
        verifyImages(projection, body.overlay.changes);
        return Object.values(body.overlay.changes).map(({ diff, expectedEntryGeneration }) => {
          const row = lookup(projection, diff.entry);
          if (!row?.fields.some(field => field.fieldId === diff.fieldId && field.editable) ||
              row.record.generation !== expectedEntryGeneration) throw new Error("access_denied");
          return diff;
        });
      };
      const rendered = await host.preview(grant, args, load(data));
      if (rendered?.draftId !== args.source.draftId || rendered.generation !== args.source.generation)
        return null;
      const latest = await host.read(initial);
      if (latest.revision !== data.revision || !Object.keys(binding).every(k => latest[k] === binding[k]) || !check()) throw new Error("access_denied");
      load(latest);
      return rendered;
    },
  });
  const { workspaceId, principal, permissionRevision, grantId } = initial;
  const binding = { workspaceId, principal, permissionRevision, grantId, ...(initial.preset && { preset: initial.preset }) };
  const store = proposals(host.drafts.directory, binding, check);
  const describe = ({ draftId, generation, baseRevision, expires, review }, revision) => ({
    draftId, generation, baseRevision, expiresAt: new Date(expires).toISOString(),
    state: expires <= Date.now() ? "expired" : review ? (review.state === "accepted" ? "accepted" : "closed") : baseRevision === revision ? "open" : "stale",
    reviewUrl: origin.origin + "/review/" + draftId,
  });
  async function run(name, args, attempt) {
    if (!name.startsWith("composer_draft_") && name !== "composer_receipt_get") {
      const response = await reader.call(name, args);
      if (name === "composer_guide" && response.ok) return { ...response.data, access: "draft",
        capabilities: available.tools.map(tool => tool.name), limits: { maxPatchOps: 20, maxUploadBytes: host.drafts.decode ? 1048576 : 0 } };
      if (!response.ok) throw new Error(response.error.code);
      return response.data;
    }
    const upload = name === "composer_draft_asset_upload";
    const image = upload ? await prepareImage(args, host.drafts.decode) : null;
    const data = globalThis.structuredClone(await host.read(initial));
    if (data.preset !== initial.preset || !Object.keys(binding).every(k => binding[k] === data[k])) throw new Error("access_denied");
    if (name === "composer_receipt_get") {
      const row = store.receipt(args.operationKey);
      if (row.status === "unknown") return row;
      return { status: row.status, draft: describe(row, data.revision),
        ...(row.created ? { created: row.created } : {}), ...(row.staged ? { staged: row.staged } : {}) };
    }
    if (name === "composer_draft_get") {
      const row = store.get(args.draftId);
      verifyImages(data, row.overlay.changes);
      const changes = Object.values(row.overlay.changes).map(item => item.diff);
      if (args.cursor || args.limit < changes.length) throw new Error("unsupported");
      return { draft: describe(row, data.revision), changes, impact, nextCursor: null };
    }
    const open = name === "composer_draft_open";
    const prepare = open ? () => ({ overlay: { title: args.title, changes: {} } }) : image ?? patch(data, args, host.drafts);
    // Only an error after store.stage starts can leave a write behind; earlier failures wrote nothing.
    attempt.writing = true;
    const row = store.stage(name, args, data.revision, prepare);
    const draft = describe(row, data.revision);
    return open ? draft : upload ? { draft, staged: row.staged } : { draft, created: row.created, impact };
  }
  return {
    close: store.close,
    list: async () => valid(await host.authorize()) && check() ? available : null,
    async call(name, args) {
      const tool = tools.get(name);
      if (!tool || !available.tools.some(item => item.name === name) || !valid(await host.authorize()) || !check()) return fail("access_denied");
      if (!tool.input.safeParse(args).success) return fail("validation");
      const attempt = { writing: false };
      try {
        const result = { ok: true, data: await run(name, args, attempt) };
        if (!valid(await host.authorize()) || !check()) return fail("access_denied");
        return tool.output.safeParse(result).success ? result : fail("unsupported");
      } catch (error) {
        if (recovery.has(error?.message)) return fail(error.message);
        if (attempt.writing) return fail("commit_uncertain");
        console.error(`[zudo-composer mcp] ${name} failed before any write: ${diagnostic(error)}`);
        return fail("unsupported");
      }
    },
  };
}
