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

function patch(data, input) {
  return overlay => {
    const changes = globalThis.structuredClone(overlay.changes);
    const seen = new Set();
    for (const change of input.changes) {
      if (change.kind !== "entry.update") throw new Error("unsupported");
      const { providerId, modelId, recordId } = change.entry;
      const row = data.entries.find(({ record: { entry } }) => entry.providerId === providerId &&
        entry.modelId === modelId && entry.recordId === recordId);
      if (!row) throw new Error("access_denied");
      if (row.record.generation !== change.expectedEntryGeneration) throw new Error("conflict");
      for (const field of change.fields) {
        const { fieldId } = field;
        const descriptor = row.fields.find(item => item.fieldId === fieldId);
        if (!descriptor?.editable || field.valuePath?.length) throw new Error("access_denied");
        const id = JSON.stringify([providerId, modelId, recordId, fieldId]);
        if (seen.has(id) || seen.size >= 20) throw new Error("validation");
        seen.add(id);
        if (field.op === "clear" ? descriptor.required : !z.fromJSONSchema(descriptor.schema).safeParse(field.value).success)
          throw new Error("validation");
        const before = Object.hasOwn(row.values, fieldId) ? row.values[fieldId] : null;
        const diff = { entry: change.entry, fieldId, before, after: field.op === "clear" ? null : field.value, kind: field.op };
        changes[id] = { diff, expectedEntryGeneration: change.expectedEntryGeneration };
      }
    }
    if (Object.keys(changes).length > 20 || Buffer.byteLength(JSON.stringify(changes)) > 128 * 1024) throw new Error("too_large");
    return { overlay: { ...overlay, changes }, created: [] };
  };
}

export async function draftSession(host) {
  const initial = globalThis.structuredClone(await host.authorize());
  const origin = new URL(initial.previewOrigin);
  if (origin.protocol !== "http:" || origin.origin !== initial.previewOrigin ||
      !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) throw new Error("access_denied");
  const valid = grant => grant?.profile === "draft" && grant.active === true &&
    ["principal", "workspaceId", "grantId", "permissionRevision", "previewOrigin"].every(k => grant[k] === initial[k]) &&
    (grant.expiresAt === null || Date.parse(grant.expiresAt) > Date.now());
  const check = () => valid(host.drafts.current());
  if (!valid(initial) || !check()) throw new Error("access_denied");
  const available = { tools: catalog.tools.filter(tool => host.drafts.decode || tool.name !== "composer_draft_asset_upload") };
  const reader = await readSession({
    authorize: async () => valid(await host.authorize()) && check() ? { ...initial, profile: "read" } : null,
    read: () => host.read(initial), preview: host.preview,
  });
  const { workspaceId, principal, permissionRevision, grantId } = initial;
  const binding = { workspaceId, principal, permissionRevision, grantId };
  const store = proposals(host.drafts.directory, binding, check);
  const describe = ({ draftId, generation, baseRevision, expires }, revision) => ({
    draftId, generation, baseRevision, expiresAt: new Date(expires).toISOString(),
    state: expires <= Date.now() ? "expired" : baseRevision === revision ? "open" : "stale",
    reviewUrl: origin.origin + "/review/" + draftId,
  });
  async function run(name, args) {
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
    if (!Object.keys(binding).every(k => binding[k] === data[k])) throw new Error("access_denied");
    if (name === "composer_receipt_get") {
      const row = store.receipt(args.operationKey);
      if (row.status === "unknown") return row;
      return { status: row.status, draft: describe(row, data.revision),
        ...(row.created ? { created: row.created } : {}), ...(row.staged ? { staged: row.staged } : {}) };
    }
    if (name === "composer_draft_get") {
      const row = store.get(args.draftId);
      const changes = Object.values(row.overlay.changes).map(item => item.diff);
      if (args.cursor || args.limit < changes.length) throw new Error("unsupported");
      return { draft: describe(row, data.revision), changes, impact, nextCursor: null };
    }
    const open = name === "composer_draft_open";
    const prepare = open ? () => ({ overlay: { title: args.title, changes: {} } }) : image ?? patch(data, args);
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
      try {
        const result = { ok: true, data: await run(name, args) };
        if (!check() || !valid(await host.authorize())) return fail("access_denied");
        return tool.output.safeParse(result).success ? result : fail("unsupported");
      } catch (error) {
        return fail(recovery.has(error.message) ? error.message : "commit_uncertain");
      }
    },
  };
}
