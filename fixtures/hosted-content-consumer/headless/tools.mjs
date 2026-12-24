/* global TextEncoder */
// Hosted MCP tool profiles for one site: `read` and `propose`. Host code, runtime-neutral (Worker or Node).
// It follows the conventions of Composer's local MCP profiles (docs/mcp.md): the same tool names where the meaning
// matches, the same `{ ok, data }` / `{ ok: false, error: { code, recovery } }` envelope, scope taken from the
// grant only, and no approval or publication tool. Proposals are Content-AI proposals whose candidate comes from
// the MCP client instead of a model; only a human in the authenticated editor can review and Apply them.
import { EditorialError, HostedContentError, createContentAiService, createHostedContentEditorial } from "zudo-composer/hosted-content";
import { z } from "zod";

const ref = { type: "object", additionalProperties: false, required: ["providerId", "modelId", "recordId"],
  properties: { providerId: { type: "string", minLength: 1 }, modelId: { type: "string", minLength: 1 }, recordId: { type: "string", minLength: 1 } } };
const modelRef = { type: "object", additionalProperties: false, required: ["providerId", "modelId"],
  properties: { providerId: { type: "string", minLength: 1 }, modelId: { type: "string", minLength: 1 } } };
const perspective = { type: "string", enum: ["working", "published"] };
const page = { cursor: { type: "string", maxLength: 200 }, limit: { type: "integer", minimum: 1, maximum: 50 } };
const object = (properties = {}, required = []) => ({ type: "object", additionalProperties: false, properties, required });
const anyObject = { type: "object" };

export const HOSTED_MCP_TOOLS = [
  { name: "composer_guide", profile: "read", description: "Site, access, capabilities and the current working and published identities. Call first.",
    inputSchema: object() },
  { name: "composer_models_list", profile: "read", description: "Content models visible to this grant, with their fields and which fields a proposal may change.",
    inputSchema: object() },
  { name: "composer_entries_list", profile: "read", description: "Entries of one model in the working or published perspective.",
    inputSchema: object({ model: modelRef, perspective, ...page }, ["model"]) },
  { name: "composer_entry_get", profile: "read", description: "One Entry's values and the opaque `expected` precondition a proposal quotes back.",
    inputSchema: object({ entry: ref, perspective }, ["entry"]) },
  { name: "composer_routes_list", profile: "read", description: "The published site's projected routes: what code templates and the static build render.",
    inputSchema: object() },
  { name: "composer_proposal_create", profile: "propose", description: "Propose new text for the proposable fields of one Entry, keyed by field key. Nothing is saved to Content; a human reviews it at reviewUrl.",
    inputSchema: object({ entry: ref, expected: { type: "string", minLength: 1, maxLength: 2000 },
      values: { type: "object", minProperties: 1, maxProperties: 20, additionalProperties: { type: "string", maxLength: 50000 } },
      summary: { type: "string", minLength: 1, maxLength: 2000 } }, ["entry", "expected", "values", "summary"]) },
  { name: "composer_proposal_get", profile: "propose", description: "A proposal this grant created and its review state: open, stale, expired, applied or undone.",
    inputSchema: object({ proposalId: { type: "string", pattern: "^[A-Za-z0-9-]{8,80}$" } }, ["proposalId"]) },
].map(tool => ({ ...tool, outputSchema: anyObject }));

const validators = new Map(HOSTED_MCP_TOOLS.map(tool => [tool.name, z.fromJSONSchema(tool.inputSchema)]));
const recovery = { validation: "correct_input", too_large: "correct_input", not_found: "reread", stale_source: "reread", access_denied: "reauthorize", forbidden_field: "stop", unsupported: "stop" };
const fail = code => ({ ok: false, error: { code, recovery: recovery[code], message: "Request unavailable. Check the current scope and identities." } });
const codeOf = error => {
  const code = error instanceof EditorialError || error instanceof HostedContentError ? error.code : null;
  if (code === "not-found") return "not_found";
  if (code === "revision-conflict" || code === "baseline-conflict" || code === "definition-conflict") return "stale_source";
  if (code === "forbidden") return "forbidden_field";
  if (code === "invalid-request" || code === "invalid-value") return "validation";
  if (code === "unavailable") return "unsupported";
  return null;
};

// The Content-AI service writes only these kinds; the list answers clients before they try another.
const PROPOSABLE_KINDS = new Set(["text", "long-text", "markdown"]);

/** The host policy, narrowed per model by a grant's own field list when it has one. A grant never adds a field. */
export function narrowFieldPolicy(contentFields, grantFields) {
  if (!Array.isArray(contentFields)) throw new Error("The host must pass its Content-AI field policy");
  if (grantFields === undefined) return contentFields.map(item => ({ ...item, fieldIds: [...item.fieldIds] }));
  return contentFields.map(item => {
    const allowed = grantFields.find(entry => entry.providerId === item.providerId && entry.modelId === item.modelId)?.fieldIds ?? [];
    return { ...item, fieldIds: item.fieldIds.filter(id => allowed.includes(id)) };
  });
}

/**
 * One request's tool session. Everything trusted comes from the host: `grant` (resolved by the host's own
 * authentication), `serviceFor(source)` (the site's Hosted Content service for the grant's actor, read-only for
 * MCP), `published()` (the activated baseline's projection), the proposal `store` and `owner`, and the editor's
 * `reviewOrigin`. Nothing in the request names an actor, site, role, store or origin.
 *
 * `contentFields` is the host's Content-AI field policy (`{ providerId, modelId, fieldIds }[]`), the same one its
 * editor applies with. A grant may narrow it with its own `fields` list of the same shape, never widen it. Only text
 * fields (`text`, `long-text`, `markdown`) are proposable; references and assets stay editor-only.
 */
export function createHostedMcpSession({ grant, serviceFor, published, store, owner, reviewOrigin, contentFields }) {
  const actor = { id: grant.actorId };
  const policy = narrowFieldPolicy(contentFields, grant.fields);
  const available = HOSTED_MCP_TOOLS.filter(tool => tool.profile === "read" || grant.profile === "propose");
  const editorial = createHostedContentEditorial({ service: serviceFor, provenance: { actor, source: "remote-mcp" } });
  const contentAi = proposer => createContentAiService({
    boundary: provenance => createHostedContentEditorial({ service: serviceFor, provenance: { ...provenance, source: "remote-mcp" } }),
    actor, owner, proposer, store, contentFields: policy, createId: () => globalThis.crypto.randomUUID(),
    // MCP never applies. Apply and Undo happen only in the authenticated editor under the person's own session.
    canApply: false,
  });
  const reviewUrl = proposal => `${reviewOrigin}/?review=${encodeURIComponent(proposal.id)}&entry=${encodeURIComponent(proposal.entry.recordId)}`;
  const describe = async ({ proposal, applied, undone }) => {
    let state = undone ? "undone" : applied ? "applied" : Date.now() > Date.parse(proposal.expiresAt) ? "expired" : "open";
    if (state === "open") {
      const current = await editorial.readEntry({ entry: proposal.entry, perspective: "working" });
      if (current.expected !== proposal.expected) state = "stale";
    }
    return { proposal: { id: proposal.id, entry: proposal.entry, summary: proposal.summary, values: proposal.values, differences: proposal.differences,
      candidateDigest: proposal.candidateDigest, createdAt: proposal.createdAt, expiresAt: proposal.expiresAt }, state, reviewUrl: reviewUrl(proposal) };
  };

  const proposableIds = (providerId, modelId) => policy.find(item => item.providerId === providerId && item.modelId === modelId)?.fieldIds ?? [];

  async function run(name, args) {
    const service = serviceFor("remote-mcp");
    switch (name) {
      case "composer_guide": {
        const state = await service.readState(actor);
        const site = await published();
        return { site: site.siteId, access: grant.profile, capabilities: available.map(tool => tool.name),
          working: { draftRevision: state.draftRevision }, published: { baseline: site.baseline },
          limits: { proposableFields: grant.profile === "propose" ? policy : [], proposableKinds: [...PROPOSABLE_KINDS], maxValueLength: 50000 }, reviewPolicy: "human", reviewOrigin };
      }
      case "composer_models_list": {
        const models = await service.listModels(actor);
        return { items: models.map(row => ({ model: { providerId: row.providerId, modelId: row.model.id }, name: row.model.document.name, kind: row.model.document.kind,
          workingEntries: row.workingEntries, publishedEntries: row.publishedEntries,
          fields: row.model.document.fields.map(field => ({ fieldId: field.id, key: field.key, label: field.label, kind: field.kind, required: field.required,
            proposable: grant.profile === "propose" && PROPOSABLE_KINDS.has(field.kind) && proposableIds(row.providerId, row.model.id).includes(field.id) })) })) };
      }
      case "composer_entries_list": {
        const result = await service.listEntries(actor, { perspective: args.perspective ?? "working", providerId: args.model.providerId, modelId: args.model.modelId,
          ...(args.cursor ? { cursor: args.cursor } : {}), ...(args.limit ? { limit: args.limit } : {}) });
        return { items: result.entries.map(row => ({ entry: row.entry, status: row.status, lifecycle: row.lifecycle, updatedAt: row.updatedAt, values: row.values })), nextCursor: result.nextCursor };
      }
      case "composer_entry_get": {
        const view = await editorial.readEntry({ entry: args.entry, perspective: args.perspective ?? "working" });
        return { entry: view.entry, perspective: view.perspective, status: view.status, lifecycle: view.lifecycle, values: view.values,
          workingRevisionId: view.workingRevisionId, expected: view.expected };
      }
      case "composer_routes_list": {
        const site = await published();
        return { baseline: site.baseline, routes: site.routes, renderData: site.renderData };
      }
      case "composer_proposal_create": {
        const current = await editorial.readEntry({ entry: args.entry, perspective: "working" });
        if (current.expected !== args.expected) return fail("stale_source");
        // The client's text is the candidate. The Content-AI service still scopes fields, validates values against
        // the host policy and records the proposal create-only before it is acknowledged.
        const proposer = { label: `Remote MCP (${grant.clientLabel ?? "agent"})`, async propose() { return { kind: "proposal", values: args.values, summary: args.summary }; } };
        const result = await contentAi(proposer).prepare({ entry: args.entry, instruction: args.summary });
        if (result.status !== "proposed") return fail("validation");
        if (result.proposal.expected !== args.expected) return fail("stale_source");
        return describe({ proposal: result.proposal, applied: null, undone: null });
      }
      case "composer_proposal_get":
        return describe(await contentAi(null).read({ proposalId: args.proposalId }));
      default:
        return fail("access_denied");
    }
  }

  return {
    async list() { return { tools: available.map(({ name, description, inputSchema, outputSchema }) => ({ name, description, inputSchema, outputSchema })) }; },
    async call(name, args) {
      if (!available.some(tool => tool.name === name)) return fail("access_denied");
      if (!validators.get(name).safeParse(args).success) return fail("validation");
      try {
        const data = await run(name, args);
        if (data?.ok === false) return data;
        const envelope = { ok: true, data };
        if (new TextEncoder().encode(JSON.stringify(envelope)).length > 256 * 1024) return fail("too_large");
        return envelope;
      } catch (error) {
        const code = codeOf(error);
        if (code) return fail(code);
        throw error;
      }
    },
  };
}
