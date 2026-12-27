// src/hosted-authoring/remote.ts
/** Records every write rewrites from the fresh read (the domain's own bookkeeping), so they never mean "same record changed". */
var AUTHORING_BOOKKEEPING_RECORDS = ["meta"];
var HostedAuthoringConflict = class extends Error {
	records;
	code = "conflict";
	constructor(message, records = []) {
		super(message);
		this.records = records;
		this.name = "HostedAuthoringConflict";
	}
};
var encoder = new TextEncoder();
function hex(bytes) {
	return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function digests(records) {
	return new Map(await Promise.all(records.map(async (record) => [record.id, hex(await crypto.subtle.digest("SHA-256", encoder.encode(record.json)))])));
}
function createRemoteRecordTransactions(options) {
	const request = options.fetch ?? ((input, init) => fetch(input, init));
	const base = `${options.base.replace(/\/+$/, "")}/domains/${encodeURIComponent(options.domain)}`;
	const bookkeeping = new Set(options.bookkeeping ?? AUTHORING_BOOKKEEPING_RECORDS);
	const conflict = options.conflict ?? ((message, records) => new HostedAuthoringConflict(message, records));
	const key = crypto.subtle.generateKey({
		name: "HMAC",
		hash: "SHA-256"
	}, false, ["sign", "verify"]);
	let latest;
	let longestToken = 0;
	async function identify(head, records) {
		if (latest?.head === head) return latest;
		const hashes = await digests(records);
		const payload = JSON.stringify([head, [...hashes]]);
		const token = hex(await crypto.subtle.sign("HMAC", await key, encoder.encode(payload))) + payload;
		longestToken = Math.max(longestToken, token.length);
		latest = {
			head,
			token,
			hashes
		};
		return latest;
	}
	async function baseline(token) {
		const invalid = () => conflict("The workspace changed since it was read. Re-read and retry.", []);
		if (typeof token !== "string" || token.length > longestToken || !/^[0-9a-f]{64}\[/.test(token)) throw invalid();
		const signature = Uint8Array.from(token.slice(0, 64).match(/../g), (byte) => parseInt(byte, 16));
		const payload = token.slice(64);
		if (!await crypto.subtle.verify("HMAC", await key, signature, encoder.encode(payload))) throw invalid();
		return new Map(JSON.parse(payload)[1]);
	}
	async function json(response) {
		const body = await response.json().catch(() => null);
		if (!response.ok) {
			if (response.status === 409) throw conflict(body?.message ?? "The workspace changed. Re-read and retry.", []);
			throw new Error(body?.message ?? `The authoring server answered ${response.status}.`);
		}
		return body;
	}
	async function read(signal) {
		const snapshot = await json(await request(base, {
			headers: { accept: "application/json" },
			credentials: "same-origin",
			signal
		}));
		const head = snapshot.mutationToken;
		const { token, hashes } = await identify(head, snapshot.records);
		return {
			head,
			hashes,
			snapshot: {
				...snapshot,
				mutationToken: token
			}
		};
	}
	return {
		root: `hosted-authoring:${options.domain}`,
		snapshot: async () => (await read()).snapshot,
		async mutationToken() {
			const head = (await json(await request(`${base}/head`, {
				headers: { accept: "application/json" },
				credentials: "same-origin"
			}))).mutationToken;
			return latest?.head === head ? latest.token : (await read()).snapshot.mutationToken;
		},
		async commit(plan, { expectedMutationToken, signal } = {}) {
			const attempts = Math.max(1, (options.retries ?? 3) + 1);
			for (let attempt = 1;; attempt++) {
				signal?.throwIfAborted();
				const { head, hashes, snapshot: fresh } = await read(signal);
				const next = await plan(structuredClone(fresh));
				signal?.throwIfAborted();
				const nextById = new Map(next.records.map((record) => [record.id, record.json]));
				const freshById = new Map(fresh.records.map((record) => [record.id, record.json]));
				const upserts = next.records.filter((record) => freshById.get(record.id) !== record.json);
				const deletes = fresh.records.filter((record) => !nextById.has(record.id)).map((record) => record.id);
				if (expectedMutationToken !== void 0 && expectedMutationToken !== fresh.mutationToken) {
					const baseDigests = await baseline(expectedMutationToken);
					const changed = [...upserts.map((record) => record.id), ...deletes].filter((id) => !bookkeeping.has(id) && baseDigests.get(id) !== hashes.get(id));
					if (changed.length) throw conflict(`Someone else changed ${changed.length === 1 ? "this record" : "these records"} since it was read: ${changed.slice(0, 5).join(", ")}.`, changed);
				}
				signal?.throwIfAborted();
				if (!upserts.length && !deletes.length) return structuredClone(next.result);
				const response = await request(`${base}/commit`, {
					method: "POST",
					credentials: "same-origin",
					signal,
					headers: {
						"content-type": "application/json",
						accept: "application/json"
					},
					body: JSON.stringify({
						expectedMutationToken: head,
						upserts,
						deletes
					})
				});
				if (response.status === 409 && attempt < attempts) continue;
				await json(response);
				return structuredClone(next.result);
			}
		}
	};
}
export { AUTHORING_BOOKKEEPING_RECORDS, HostedAuthoringConflict, createRemoteRecordTransactions };
