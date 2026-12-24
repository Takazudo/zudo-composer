/* global TextEncoder */
import { z } from "zod";
import catalog from "./read-tools.json" with { type: "json" };

const tools = new Map(catalog.tools.map(tool => [tool.name, {
  input: z.fromJSONSchema(tool.inputSchema), output: z.fromJSONSchema(tool.outputSchema),
}]));
const key = ref => JSON.stringify([ref.providerId, ref.modelId, ref.recordId, ref.assetId, ref.versionId]);
const includes = (query, ...fields) => !query || fields.some(field => field?.toLowerCase().includes(query.toLowerCase()));
const failure = (code, recovery = "stop") => ({ ok: false, error: { code, recovery, message: "Request unavailable. Check the current scope and revision." } });
const denied = () => failure("access_denied", "reauthorize");
const stale = () => failure("stale_source", "reread");
const missing = () => failure("not_found", "reread");
const bind = grant => JSON.stringify([grant.workspaceId, grant.principal, grant.grantId, grant.permissionRevision, grant.previewOrigin, grant.preset]);
const valid = grant => grant?.profile === "read" && grant.active === true &&
  [grant.workspaceId, grant.principal, grant.grantId, grant.permissionRevision].every(item => typeof item === "string" && item.length > 0) &&
  (grant.expiresAt === null || Date.parse(grant.expiresAt) > Date.now());

/** A host projection is already scoped. Never accept a raw provider snapshot as a tool response. */
export async function readSession(host) {
  const initial = globalThis.structuredClone(await host.authorize());
  if (!valid(initial)) throw new Error("Unavailable");
  const binding = bind(initial);
  const available = initial.preset === "project-authoring" && !host.preview
    ? { tools: catalog.tools.filter(tool => tool.name !== "composer_preview") } : catalog;
  // Web Crypto, so the read profile needs no Node built-in: a per-session HMAC key signs pagination cursors.
  const secret = await globalThis.crypto.subtle.importKey("raw", globalThis.crypto.getRandomValues(new Uint8Array(32)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const hmac = async text => [...new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", secret, new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, "0")).join("");
  async function access() {
    const grant = await host.authorize();
    return valid(initial) && valid(grant) && bind(grant) === binding ? grant : null;
  }
  async function call(name, args) {
    const grant = await access();
    const tool = name === "composer_preview" && initial.preset === "project-authoring" && host.draftPreview
      ? host.previewSchema : tools.get(name);
    if (!grant || !tool) return denied();
    if (!tool.input.safeParse(args).success) return failure("validation", "correct_input");
    const data = globalThis.structuredClone(await host.read(grant));
    if (data.preset !== grant.preset || data.workspaceId !== grant.workspaceId || data.permissionRevision !== grant.permissionRevision ||
      data.principal !== grant.principal || data.grantId !== grant.grantId) return denied();
    const draftPreview = name === "composer_preview" && grant.preset === "project-authoring" && args.source.draftId && host.draftPreview;
    if (!draftPreview && name !== "composer_guide" && args.source.revision !== data.revision) return stale();
    const { cursor, limit = 20, ...filter } = args;
    const sign = async offset => offset + "." + await hmac(JSON.stringify([name, filter, limit, offset]));
    const start = cursor === undefined ? 0 : Number(cursor.split(".")[0]);
    if (cursor !== undefined && (!Number.isSafeInteger(start) || start < 1 || await sign(start) !== cursor)) return stale();
    const next = await sign(start + limit);
    const batch = items => ({ items: items.slice(start, start + limit), nextCursor: start + limit < items.length ? next : null });
    const page = data.pages.find(row => row.page.path === args.path);
    const scoped = ref => data.entries.find(row => key(row.record.entry) === key(ref));
    let result;
    switch (name) {
      case "composer_guide":
        result = { workspaceId: grant.workspaceId, site: data.site, revision: data.revision, access: "read",
          capabilities: available.tools.map(item => item.name), expiresAt: grant.expiresAt, limits: { maxUploadBytes: 0, maxPatchOps: 0 }, reviewPolicy: "human" };
        break;
      case "composer_pages_list":
        result = batch(data.pages.map(row => row.page).filter(row =>
          (args.parent === undefined || row.parent === args.parent) && includes(args.query, row.label, row.path)));
        break;
      case "composer_page_get": {
        if (!page) return missing();
        const { items, nextCursor } = batch(page.locations);
        result = { ...page, locations: items, nextCursor };
        break;
      }
      case "composer_models_list":
        result = batch(data.models.filter(row => (!args.model || key(row.model) === key(args.model)) && includes(args.query, row.label, row.model.modelId)));
        break;
      case "composer_entries_list":
        if (args.path && !page) return missing();
        result = batch(data.entries.map(row => row.record).filter(row =>
          row.entry.modelId === args.model.modelId && row.entry.providerId === args.model.providerId &&
          (!page || page.locations.some(location => location.entry && key(location.entry) === key(row.entry))) &&
          (!args.lifecycle || row.lifecycle === args.lifecycle) && includes(args.query, row.label, row.detail, row.entry.recordId)));
        break;
      case "composer_entry_get": {
        const entry = scoped(args.entry);
        if (!entry) return missing();
        const fields = new Set(entry.fields.map(field => field.fieldId));
        result = { ...entry, values: Object.fromEntries(Object.entries(entry.values).filter(([id]) => fields.has(id))) };
        break;
      }
      case "composer_assets_list":
        result = batch(data.assets.filter(row => {
          const kind = row.mime.startsWith("image/") ? "image" : row.mime.startsWith("text/") ? "text"
            : /zip|gzip|tar/.test(row.mime) ? "archive" : "document";
          return row.kind !== "staged" && (!args.asset || key(args.asset) === key(row.asset)) &&
            (args.folderId === undefined || row.folderId === args.folderId) && (!args.kind || args.kind === kind) && includes(args.query, row.fileName);
        }));
        break;
      case "composer_usage_get": {
        const target = args.target;
        let impact;
        if (target.asset) {
          if (!data.assets.some(row => row.kind !== "staged" && key(row.asset) === key(target.asset))) return missing();
          impact = data.assetUsage?.find(row => key(row.asset) === key(target.asset))?.impact;
        } else {
          const entry = scoped(target.entry);
          if (!entry || (target.fieldId && !entry.fields.some(field => field.fieldId === target.fieldId))) return missing();
          impact = entry.impact;
        }
        if (!impact) return failure("unsupported");
        const { items, nextCursor } = batch(impact.locations.filter(row =>
          (!target.fieldId || row.fieldIds.includes(target.fieldId)) &&
          (!target.valuePath || JSON.stringify(row.valuePath) === JSON.stringify(target.valuePath))));
        result = { ...impact, locations: items, nextCursor };
        break;
      }
      case "composer_preview": {
        if (!page || (args.locationId && !page.locations.some(row => row.locationId === args.locationId))) return missing();
        if (args.includeImage) return failure("unsupported");
        if (!host.preview) return failure("renderer_unavailable");
        const rendered = draftPreview ? await host.draftPreview(grant, args, data) : await host.preview(grant, args);
        const expires = Date.parse(rendered?.expiresAt);
        if (!rendered || rendered.revision !== data.revision || rendered.path !== args.path ||
          !(expires > Date.now() && expires <= Date.now() + 900000)) return failure("renderer_unavailable");
        const url = new URL(rendered.previewUrl);
        if (url.origin !== grant.previewOrigin || url.username || url.password || url.search || url.hash ||
          !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return denied();
        result = { source: args.source, path: args.path, renderId: rendered.renderId, previewUrl: url.href,
          expiresAt: rendered.expiresAt, locationIds: page.locations.slice(0, 100).map(row => row.locationId),
          metadata: page.metadata, issues: rendered.issues, imageIncluded: false };
        break;
      }
      default: return denied();
    }
    if (!await access()) return denied();
    if (grant.preset === "project-authoring" && name === "composer_preview") {
      const latest = await host.read(grant);
      if (bind({ ...latest, previewOrigin: grant.previewOrigin }) !== binding || latest.revision !== data.revision || !await access()) return denied();
    }
    const envelope = { ok: true, data: result };
    if (!tool.output.safeParse(envelope).success) return failure("unsupported");
    if (new TextEncoder().encode(JSON.stringify(envelope)).length > 256 * 1024) return failure("too_large", "correct_input");
    return envelope;
  }
  return { call, list: async () => await access() ? available : null };
}
