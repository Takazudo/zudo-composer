// src/hosted-content/types.ts
var HostedContentError = class extends Error {
	code;
	diagnostics;
	restoreDiagnostics;
	constructor(code, message, diagnostics, restoreDiagnostics) {
		super(message);
		this.code = code;
		this.diagnostics = diagnostics;
		this.restoreDiagnostics = restoreDiagnostics;
		this.name = "HostedContentError";
	}
};
/**
* Recognized by name, because the installed package holds this class twice: `hosted-content`, whose copy a host throws,
* and `hosted-authoring/server`, which reports it, are separate bundles, so `instanceof` is false between them.
*/
function isHostedContentError(error) {
	return error instanceof Error && error.name === "HostedContentError" && typeof error.code === "string";
}
/** The identity part of a state; never its content. */
function stateIdentity(state) {
	return {
		draftRevision: state.draftRevision,
		baseline: {
			gitSha: state.baseline.gitSha,
			contentDigest: state.baseline.contentDigest
		},
		definition: state.definition,
		integrationFence: state.integrationFence
	};
}
/** A refusal that names every incomplete Entry (model/record), so a person can go straight to what blocks publishing. */
function incompleteEntriesMessage(lead, diagnostics) {
	const byEntry = /* @__PURE__ */ new Map();
	for (const issue of diagnostics) {
		const key = `${issue.modelId}/${issue.entryId}`;
		byEntry.set(key, [...byEntry.get(key) ?? [], issue.message]);
	}
	const named = [...byEntry].slice(0, 5).map(([entry, messages]) => `${entry}: ${[...new Set(messages)].join(" ")}`);
	const more = byEntry.size > named.length ? ` And ${byEntry.size - named.length} more Entr${byEntry.size - named.length === 1 ? "y" : "ies"}.` : "";
	return `${lead} ${named.join(" ")}${more}`.trim();
}
// src/hosted-content/canonical.ts
/** JSON canonicalization used for identities. Rejects values JSON would silently lose. */
function canonicalSerialize(value) {
	const ancestors = /* @__PURE__ */ new Set();
	function encode(item) {
		if (item === null || typeof item === "boolean" || typeof item === "string") return JSON.stringify(item);
		if (typeof item === "number" && Number.isFinite(item)) return JSON.stringify(item);
		if (typeof item !== "object" || item === null || ancestors.has(item)) throw new TypeError("Expected finite, acyclic JSON.");
		const prototype = Object.getPrototypeOf(item);
		if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) throw new TypeError("Expected plain JSON objects.");
		ancestors.add(item);
		let result;
		if (Array.isArray(item)) {
			const values = [];
			for (let index = 0; index < item.length; index++) values.push(encode(item[index]));
			result = `[${values.join(",")}]`;
		} else result = `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${encode(item[key])}`).join(",")}}`;
		ancestors.delete(item);
		return result;
	}
	return encode(value);
}
export { stateIdentity as a, isHostedContentError as i, HostedContentError as n, incompleteEntriesMessage as r, canonicalSerialize as t };
