import { z } from "zod";
import { r as createContentAiService } from "./chunks/ai-CVNO5gAb.mjs";
import { t as EditorialError } from "./chunks/types-Bc-14jHP.mjs";
import { t as createHostedContentEditorial } from "./chunks/editorial-BZ0Fhu3C.mjs";
import { n as HostedContentError } from "./chunks/canonical-DKDNTEk9.mjs";
// src/hosted-content/mcp.ts
/** Protocol versions this core speaks, newest first. */
var MCP_PROTOCOL_VERSIONS = [
	"2025-11-25",
	"2025-06-18",
	"2025-03-26"
];
/** Spec: a Streamable HTTP server that receives no MCP-Protocol-Version header assumes this version. */
var MCP_DEFAULT_HTTP_PROTOCOL_VERSION = "2025-03-26";
var record = (value) => !!value && typeof value === "object" && !Array.isArray(value);
/** The transport-neutral JSON-RPC dispatcher: initialize, ping, tools/list and tools/call. */
function createMcpDispatcher(options) {
	let phase = options.lifecycle === "stateless" ? "ready" : "new";
	let session = typeof options.session === "function" ? null : options.session;
	const tools = async () => session ??= await options.session();
	const reply = (id, body, invalid = false) => ({
		kind: "reply",
		invalid,
		response: {
			jsonrpc: "2.0",
			id,
			...body
		}
	});
	const error = (code, message) => ({ error: {
		code,
		message
	} });
	const unavailable = () => error(-32603, "Service unavailable");
	async function dispatch(method, params) {
		if (method === "ping") return { result: {} };
		if (method === "initialize" && (options.lifecycle === "stateless" || phase === "new")) {
			const requested = params.protocolVersion;
			if (typeof requested !== "string" || !record(params.clientInfo) || !params.clientInfo.name || !params.capabilities) return error(-32602, "Invalid initialization");
			if (options.lifecycle === "stateful") phase = "waiting";
			return { result: {
				protocolVersion: MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0],
				capabilities: { tools: { listChanged: false } },
				serverInfo: options.serverInfo,
				...options.instructions ? { instructions: options.instructions } : {}
			} };
		}
		if (phase !== "ready") return error(-32600, "Not initialized");
		if (method === "tools/list") {
			const list = await (await tools()).list();
			return list ? { result: list } : unavailable();
		}
		if (method !== "tools/call") return error(-32601, "Method not found");
		if (typeof params.name !== "string") return error(-32602, "Invalid tool name");
		const response = await (await tools()).call(params.name, params.arguments === void 0 ? {} : params.arguments);
		return { result: {
			isError: !response.ok,
			structuredContent: response,
			content: [{
				type: "text",
				text: JSON.stringify(response)
			}]
		} };
	}
	return { async receive(message) {
		if (!record(message) || message.jsonrpc !== "2.0") return reply(null, error(-32600, "Invalid request"), true);
		if (typeof message.method !== "string") {
			if (options.acceptResponses && Object.hasOwn(message, "id")) return { kind: "accepted" };
			return reply(null, error(-32600, "Invalid request"), true);
		}
		if (!Object.hasOwn(message, "id")) {
			if (message.method === "notifications/initialized" && phase === "waiting") phase = "ready";
			return { kind: "accepted" };
		}
		const id = message.id;
		if (typeof id !== "string" && !Number.isSafeInteger(id)) return reply(null, error(-32600, "Invalid request id"), true);
		const params = record(message.params) ? message.params : {};
		try {
			return reply(id, await dispatch(message.method, params));
		} catch {
			return reply(id, unavailable());
		}
	} };
}
/**
* MCP Streamable HTTP, stateless: one JSON-RPC message per POST with a JSON response, no Mcp-Session-Id and no
* server stream (GET and DELETE answer 405). Every request is authenticated again, so a revoked or expired grant
* stops working on the next call.
*/
function createStreamableHttpMcpHandler(options) {
	const maxBody = options.maxBodyBytes ?? 262144;
	const challenge = options.challenge ?? "Bearer realm=\"composer-mcp\"";
	const challengeFor = (request) => typeof challenge === "function" ? challenge(request) : challenge;
	const serverInfo = options.serverInfo ?? {
		name: "zudo-composer-hosted",
		version: "1.0.0"
	};
	const json = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), {
		status,
		headers: {
			...body === null ? {} : { "content-type": "application/json; charset=utf-8" },
			"cache-control": "no-store",
			"x-content-type-options": "nosniff",
			...headers
		}
	});
	const rpcError = (code, message, status) => json(status, {
		jsonrpc: "2.0",
		id: null,
		error: {
			code,
			message
		}
	});
	return async function handle(request) {
		const origin = request.headers.get("origin");
		if (origin !== null && !options.allowedOrigins.includes(origin)) return json(403, {
			error: "forbidden",
			message: "Origin not allowed"
		});
		if (request.method === "GET" || request.method === "DELETE") return json(405, {
			error: "method-not-allowed",
			message: "This server offers no stream and no session to end."
		}, { allow: "POST" });
		if (request.method !== "POST") return json(405, {
			error: "method-not-allowed",
			message: "Use POST"
		}, { allow: "POST" });
		const accept = request.headers.get("accept") ?? "";
		if (!/application\/json|\*\/\*/.test(accept) || !/text\/event-stream|\*\/\*/.test(accept)) return json(406, {
			error: "not-acceptable",
			message: "Accept must list application/json and text/event-stream"
		});
		if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return json(415, {
			error: "unsupported-media-type",
			message: "Send application/json"
		});
		const version = request.headers.get("mcp-protocol-version");
		if (version !== null && !MCP_PROTOCOL_VERSIONS.includes(version)) return json(400, {
			error: "unsupported-protocol-version",
			supported: MCP_PROTOCOL_VERSIONS
		});
		const grant = await options.authenticate(request);
		if (!grant) return json(401, {
			error: "unauthorized",
			message: "A valid bearer credential is required"
		}, { "www-authenticate": challengeFor(request) });
		const tooLarge = () => rpcError(-32600, "Request exceeds size limit", 413);
		if (Number(request.headers.get("content-length")) > maxBody) return tooLarge();
		let text = "";
		const reader = request.body?.getReader();
		if (reader) {
			const decoder = new TextDecoder("utf-8", { fatal: true });
			let bytes = 0;
			try {
				for (;;) {
					const { value, done } = await reader.read();
					if (done) break;
					bytes += value.byteLength;
					if (bytes > maxBody) {
						await reader.cancel().catch(() => void 0);
						return tooLarge();
					}
					text += decoder.decode(value, { stream: true });
				}
				text += decoder.decode();
			} catch {
				return rpcError(-32700, "Parse error", 400);
			}
		}
		let message;
		try {
			message = JSON.parse(text);
		} catch {
			return rpcError(-32700, "Parse error", 400);
		}
		if (Array.isArray(message)) return rpcError(-32600, "Batches are not supported", 400);
		const receipt = await createMcpDispatcher({
			lifecycle: "stateless",
			serverInfo,
			instructions: options.instructions,
			acceptResponses: true,
			session: () => options.session(grant, { protocolVersion: version ?? "2025-03-26" })
		}).receive(message);
		if (receipt.kind === "accepted") return json(202, null);
		if (options.authoring) {
			const body = receipt.response;
			if ("result" in body && record(body.result)) {
				const result = body.result.structuredContent;
				if (record(result) && result.ok === false && record(result.error) && result.error.code === "access_denied") return json(403, body, { "www-authenticate": challengeFor(request) + ", error=\"insufficient_scope\"" });
			}
			if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 262144) return rpcError(-32603, "Response exceeds size limit", 413);
		}
		return json(receipt.invalid ? 400 : 200, receipt.response);
	};
}
var ref = {
	type: "object",
	additionalProperties: false,
	required: [
		"providerId",
		"modelId",
		"recordId"
	],
	properties: {
		providerId: {
			type: "string",
			minLength: 1
		},
		modelId: {
			type: "string",
			minLength: 1
		},
		recordId: {
			type: "string",
			minLength: 1
		}
	}
};
var modelRef = {
	type: "object",
	additionalProperties: false,
	required: ["providerId", "modelId"],
	properties: {
		providerId: {
			type: "string",
			minLength: 1
		},
		modelId: {
			type: "string",
			minLength: 1
		}
	}
};
var perspective = {
	type: "string",
	enum: ["working", "published"]
};
var page = {
	cursor: {
		type: "string",
		maxLength: 200
	},
	limit: {
		type: "integer",
		minimum: 1,
		maximum: 50
	}
};
var object = (properties = {}, required = []) => ({
	type: "object",
	additionalProperties: false,
	properties,
	required
});
var HOSTED_MCP_TOOLS = [
	{
		name: "composer_guide",
		profile: "read",
		description: "Site, access, capabilities and the current working and published identities. Call first.",
		inputSchema: object()
	},
	{
		name: "composer_models_list",
		profile: "read",
		description: "Content models visible to this grant, with their fields and which fields a proposal may change.",
		inputSchema: object()
	},
	{
		name: "composer_entries_list",
		profile: "read",
		description: "Entries of one model in the working or published perspective.",
		inputSchema: object({
			model: modelRef,
			perspective,
			...page
		}, ["model"])
	},
	{
		name: "composer_entry_get",
		profile: "read",
		description: "One Entry's values and the opaque `expected` precondition a proposal quotes back.",
		inputSchema: object({
			entry: ref,
			perspective
		}, ["entry"])
	},
	{
		name: "composer_routes_list",
		profile: "read",
		description: "The published site's projected routes: what code templates and the static build render.",
		inputSchema: object()
	},
	{
		name: "composer_proposal_create",
		profile: "propose",
		description: "Propose new text for the proposable fields of one Entry, keyed by field key. Nothing is saved to Content; a human reviews it at reviewUrl.",
		inputSchema: object({
			entry: ref,
			expected: {
				type: "string",
				minLength: 1,
				maxLength: 2e3
			},
			values: {
				type: "object",
				minProperties: 1,
				maxProperties: 20,
				additionalProperties: {
					type: "string",
					maxLength: 5e4
				}
			},
			summary: {
				type: "string",
				minLength: 1,
				maxLength: 2e3
			}
		}, [
			"entry",
			"expected",
			"values",
			"summary"
		])
	},
	{
		name: "composer_proposal_get",
		profile: "propose",
		description: "A proposal this grant created and its review state: open, stale, expired, applied or undone.",
		inputSchema: object({ proposalId: {
			type: "string",
			pattern: "^[A-Za-z0-9-]{8,80}$"
		} }, ["proposalId"])
	}
].map((tool) => ({
	...tool,
	outputSchema: { type: "object" }
}));
var validators = new Map(HOSTED_MCP_TOOLS.map((tool) => [tool.name, z.fromJSONSchema(tool.inputSchema)]));
var RECOVERY = {
	validation: "correct_input",
	too_large: "correct_input",
	not_found: "reread",
	stale_source: "reread",
	access_denied: "reauthorize",
	forbidden_field: "stop",
	unsupported: "stop"
};
/** The `{ ok: false }` envelope for a tool error code. The message never echoes request data. */
function mcpToolFailure(code) {
	return {
		ok: false,
		error: {
			code,
			recovery: RECOVERY[code] ?? "stop",
			message: "Request unavailable. Check the current scope and identities."
		}
	};
}
var codeOf = (error) => {
	const code = error instanceof EditorialError || error instanceof HostedContentError ? error.code : null;
	if (code === "not-found") return "not_found";
	if (code === "revision-conflict" || code === "baseline-conflict" || code === "definition-conflict") return "stale_source";
	if (code === "forbidden") return "forbidden_field";
	if (code === "invalid-request" || code === "invalid-value") return "validation";
	if (code === "unavailable") return "unsupported";
	return null;
};
/** The kinds the Content-AI service writes; references and asset uses stay editor-only. */
var HOSTED_MCP_PROPOSABLE_KINDS = [
	"text",
	"long-text",
	"markdown"
];
var MAX_ENVELOPE_BYTES = 262144;
/** The host policy, narrowed per model by a grant's own field list when it has one. A grant never adds a field. */
function narrowFieldPolicy(contentFields, grantFields) {
	if (!Array.isArray(contentFields)) throw new TypeError("The host must pass its Content-AI field policy");
	if (grantFields === void 0) return contentFields.map((item) => ({
		...item,
		fieldIds: [...item.fieldIds]
	}));
	return contentFields.map((item) => {
		const allowed = grantFields.find((entry) => entry.providerId === item.providerId && entry.modelId === item.modelId)?.fieldIds ?? [];
		return {
			...item,
			fieldIds: item.fieldIds.filter((id) => allowed.includes(id))
		};
	});
}
/**
* One grant's hosted tool session. Proposals are Content-AI proposals whose candidate comes from the MCP client
* instead of a model; only a person in the authenticated editor can review and Apply them.
*/
function createHostedMcpSession(options) {
	const { grant, serviceFor, published, store, owner, reviewOrigin } = options;
	const source = options.source ?? "remote-mcp";
	const createId = options.createId ?? (() => globalThis.crypto.randomUUID());
	const actor = { id: grant.actorId };
	const policy = narrowFieldPolicy(options.contentFields, grant.fields);
	const scopes = grant.scopes ?? (grant.profile === "propose" ? ["read", "propose"] : ["read"]);
	const proposing = scopes.includes("propose");
	const available = HOSTED_MCP_TOOLS.filter((tool) => scopes.includes(tool.profile));
	const editorial = createHostedContentEditorial({
		service: serviceFor,
		provenance: {
			actor,
			source
		}
	});
	const contentAi = (proposer) => createContentAiService({
		boundary: (provenance) => createHostedContentEditorial({
			service: serviceFor,
			provenance: {
				...provenance,
				source
			}
		}),
		actor,
		owner,
		proposer,
		store,
		contentFields: policy,
		createId,
		canApply: false
	});
	const reviewUrl = (proposal) => `${reviewOrigin}/?review=${encodeURIComponent(proposal.id)}&entry=${encodeURIComponent(proposal.entry.recordId)}`;
	const proposableIds = (providerId, modelId) => policy.find((item) => item.providerId === providerId && item.modelId === modelId)?.fieldIds ?? [];
	const describe = async ({ proposal, applied, undone }) => {
		let state = undone ? "undone" : applied ? "applied" : Date.now() > Date.parse(proposal.expiresAt) ? "expired" : "open";
		if (state === "open") {
			if ((await editorial.readEntry({
				entry: proposal.entry,
				perspective: "working"
			})).expected !== proposal.expected) state = "stale";
		}
		return {
			proposal: {
				id: proposal.id,
				entry: proposal.entry,
				summary: proposal.summary,
				values: proposal.values,
				differences: proposal.differences,
				candidateDigest: proposal.candidateDigest,
				createdAt: proposal.createdAt,
				expiresAt: proposal.expiresAt
			},
			state,
			reviewUrl: reviewUrl(proposal)
		};
	};
	async function run(name, args) {
		const service = serviceFor(source);
		switch (name) {
			case "composer_guide": {
				const state = await service.readState(actor);
				const site = await published();
				return {
					site: site.siteId,
					access: grant.profile,
					capabilities: available.map((tool) => tool.name),
					working: { draftRevision: state.draftRevision },
					published: { baseline: site.baseline },
					limits: {
						proposableFields: proposing ? policy : [],
						proposableKinds: [...HOSTED_MCP_PROPOSABLE_KINDS],
						maxValueLength: 5e4
					},
					reviewPolicy: "human",
					reviewOrigin
				};
			}
			case "composer_models_list": return { items: (await service.listModels(actor)).map((row) => ({
				model: {
					providerId: row.providerId,
					modelId: row.model.id
				},
				name: row.model.document.name,
				kind: row.model.document.kind,
				workingEntries: row.workingEntries,
				publishedEntries: row.publishedEntries,
				fields: row.model.document.fields.map((field) => ({
					fieldId: field.id,
					key: field.key,
					label: field.label,
					kind: field.kind,
					required: field.required,
					proposable: proposing && HOSTED_MCP_PROPOSABLE_KINDS.includes(field.kind) && proposableIds(row.providerId, row.model.id).includes(field.id)
				}))
			})) };
			case "composer_entries_list": {
				const model = args.model;
				const result = await service.listEntries(actor, {
					perspective: args.perspective ?? "working",
					providerId: model.providerId,
					modelId: model.modelId,
					...args.cursor ? { cursor: args.cursor } : {},
					...args.limit ? { limit: args.limit } : {}
				});
				return {
					items: result.entries.map((row) => ({
						entry: row.entry,
						status: row.status,
						lifecycle: row.lifecycle,
						updatedAt: row.updatedAt,
						values: row.values
					})),
					nextCursor: result.nextCursor
				};
			}
			case "composer_entry_get": {
				const view = await editorial.readEntry({
					entry: args.entry,
					perspective: args.perspective ?? "working"
				});
				return {
					entry: view.entry,
					perspective: view.perspective,
					status: view.status,
					lifecycle: view.lifecycle,
					values: view.values,
					workingRevisionId: view.workingRevisionId,
					expected: view.expected
				};
			}
			case "composer_routes_list": {
				const site = await published();
				return {
					baseline: site.baseline,
					routes: site.routes,
					renderData: site.renderData
				};
			}
			case "composer_proposal_create": {
				const entry = args.entry;
				if ((await editorial.readEntry({
					entry,
					perspective: "working"
				})).expected !== args.expected) return mcpToolFailure("stale_source");
				const values = args.values, summary = args.summary;
				const proposer = {
					label: `Remote MCP (${grant.clientLabel ?? "agent"})`,
					async propose() {
						return {
							kind: "proposal",
							values,
							summary
						};
					}
				};
				const result = await contentAi(proposer).prepare({
					entry,
					instruction: summary
				});
				if (result.status !== "proposed") return mcpToolFailure("validation");
				if (result.proposal.expected !== args.expected) return mcpToolFailure("stale_source");
				return describe({
					proposal: result.proposal,
					applied: null,
					undone: null
				});
			}
			case "composer_proposal_get": return describe(await contentAi(null).read({ proposalId: args.proposalId }));
			default: return mcpToolFailure("access_denied");
		}
	}
	return {
		async list() {
			return { tools: available.map(({ name, description, inputSchema, outputSchema }) => ({
				name,
				description,
				inputSchema,
				outputSchema
			})) };
		},
		async call(name, args) {
			if (!available.some((tool) => tool.name === name)) return mcpToolFailure("access_denied");
			if (!validators.get(name)?.safeParse(args).success) return mcpToolFailure("validation");
			try {
				const data = await run(name, args);
				if (record(data) && data.ok === false) return data;
				const envelope = {
					ok: true,
					data
				};
				if (new TextEncoder().encode(JSON.stringify(envelope)).length > MAX_ENVELOPE_BYTES) return mcpToolFailure("too_large");
				return envelope;
			} catch (error) {
				const code = codeOf(error);
				if (code) return mcpToolFailure(code);
				throw error;
			}
		}
	};
}
export { HOSTED_MCP_PROPOSABLE_KINDS, HOSTED_MCP_TOOLS, MCP_DEFAULT_HTTP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSIONS, createHostedMcpSession, createMcpDispatcher, createStreamableHttpMcpHandler, mcpToolFailure, narrowFieldPolicy };
