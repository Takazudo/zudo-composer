import { E as validProjectId } from "./codes-B4SNil7B.mjs";
import { g as APP_SCOPES } from "./projects-CZ-pG7VG.mjs";
// src/hosted-teams/registry.ts
/**
* A callback is an exact https URL without credentials, query or fragment, or a native-app loopback URL registered
* without a port (`http://127.0.0.1/callback`), which matches any port per RFC 8252 §7.3.
*/
function validRedirect(value) {
	if (!URL.canParse(value)) return false;
	const url = new URL(value);
	if (url.username || url.password || url.search || url.hash || url.href !== value) return false;
	return url.protocol === "https:" || url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port === "";
}
function validClientRegistry(input) {
	if (!Array.isArray(input)) return false;
	const ids = /* @__PURE__ */ new Set();
	for (const client of input) {
		if (!client || typeof client !== "object") return false;
		const { id, project, redirect, scopes } = client;
		if (typeof id !== "string" || !/^[\w.-]{1,100}$/.test(id) || ids.has(id)) return false;
		if (!validProjectId(project) || typeof redirect !== "string" || !validRedirect(redirect)) return false;
		if (!Array.isArray(scopes) || !scopes.length || new Set(scopes).size !== scopes.length || !scopes.every((scope) => APP_SCOPES.includes(scope))) return false;
		if (Object.keys(client).some((key) => ![
			"id",
			"project",
			"redirect",
			"scopes"
		].includes(key))) return false;
		ids.add(id);
	}
	return true;
}
/** Parse APP_CLIENTS; absent means no clients. Returns null for malformed JSON or an invalid registry. */
function parseClientRegistry(value) {
	if (value === void 0 || value.trim() === "") return [];
	try {
		const parsed = JSON.parse(value);
		return validClientRegistry(parsed) ? parsed : null;
	} catch {
		return null;
	}
}
/** The registered client whose id and callback both match exactly (loopback port aside), or undefined. */
function clientFor(clients, id, redirect) {
	if (typeof id !== "string" || typeof redirect !== "string" || !URL.canParse(redirect)) return void 0;
	const client = clients.find((candidate) => candidate.id === id);
	if (!client) return void 0;
	if (client.redirect === redirect) return client;
	const registered = new URL(client.redirect), requested = new URL(redirect);
	if (registered.protocol !== "http:" || requested.protocol !== "http:" || requested.hostname !== "127.0.0.1" || !/^\d{1,5}$/.test(requested.port)) return void 0;
	if (requested.username || requested.password || requested.search || requested.hash) return void 0;
	return requested.pathname === registered.pathname && requested.href === `http://127.0.0.1:${requested.port}${registered.pathname}` ? client : void 0;
}
export { parseClientRegistry as n, validClientRegistry as r, clientFor as t };
