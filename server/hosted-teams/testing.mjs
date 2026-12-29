import { L as pkceChallenge, N as base64url, R as randomHex, x as MAIL_HANDOFF_HEADER, z as randomToken } from "./chunks/codes-CvF2LWd-.mjs";
import "./chunks/google-BM3sqhtj.mjs";
// src/hosted-teams/testing.ts
function createMemoryMailSink() {
	const messages = [];
	let mode = "accept";
	return {
		messages,
		respondWith(next) {
			mode = next;
		},
		latestCode(email) {
			return messages.filter((message) => message.email === email).at(-1)?.code;
		},
		binding: { async fetch(request) {
			if (request.method !== "POST" || request.url !== "https://mail.internal/code" || request.headers.get("Content-Type") !== "application/json") return new Response(null, { status: 400 });
			const body = await request.json();
			const { email, code, origin, purpose } = body;
			if (typeof email !== "string" || typeof code !== "string" || typeof origin !== "string" || purpose !== void 0 && purpose !== "google-link" || Object.keys(body).length !== (purpose ? 4 : 3)) return new Response(null, { status: 400 });
			messages.push(purpose ? {
				email,
				code,
				origin,
				purpose
			} : {
				email,
				code,
				origin
			});
			if (mode === "throw") throw new Error("simulated transport failure");
			if (mode === "reject") return new Response(null, {
				status: 502,
				headers: { [MAIL_HANDOFF_HEADER]: "rejected" }
			});
			if (mode === "unconfirmed") return new Response(null, { status: 504 });
			return new Response(null, {
				status: 202,
				headers: { [MAIL_HANDOFF_HEADER]: "accepted" }
			});
		} }
	};
}
async function createSimulatedGoogle(options) {
	const pair = await crypto.subtle.generateKey({
		name: "RSASSA-PKCS1-v1_5",
		modulusLength: 2048,
		publicExponent: new Uint8Array([
			1,
			0,
			1
		]),
		hash: "SHA-256"
	}, true, ["sign", "verify"]);
	const kid = randomHex(8);
	const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
	const codes = /* @__PURE__ */ new Map();
	const requests = [];
	const encode = (value) => base64url(new TextEncoder().encode(JSON.stringify(value)));
	async function sign(claims) {
		const input = `${encode({
			alg: "RS256",
			kid,
			typ: "JWT"
		})}.${encode(claims)}`;
		return `${input}.${base64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(input))))}`;
	}
	function parse(authorizationUrl) {
		const url = new URL(authorizationUrl);
		if (url.origin + url.pathname !== "https://accounts.google.com/o/oauth2/v2/auth") throw new Error("Not a Google authorization URL");
		const params = url.searchParams;
		if (params.get("client_id") !== options.clientId || params.get("response_type") !== "code" || params.get("scope") !== "openid email" || params.get("code_challenge_method") !== "S256" || !params.get("code_challenge") || !params.get("state") || !params.get("nonce") || !params.get("redirect_uri")) throw new Error("Malformed authorization request");
		return params;
	}
	const json = (status, body) => new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" }
	});
	return {
		requests,
		handles(request) {
			return request.url.startsWith("https://oauth2.googleapis.com/token") || request.url.startsWith("https://www.googleapis.com/oauth2/v3/certs");
		},
		consent(authorizationUrl, account) {
			const params = parse(authorizationUrl);
			const code = randomToken(24);
			codes.set(code, {
				challenge: params.get("code_challenge"),
				nonce: params.get("nonce"),
				redirect: params.get("redirect_uri"),
				account,
				used: false
			});
			const callback = new URL(params.get("redirect_uri"));
			callback.searchParams.set("state", params.get("state"));
			callback.searchParams.set("code", code);
			return callback.href;
		},
		cancel(authorizationUrl) {
			const params = parse(authorizationUrl);
			const callback = new URL(params.get("redirect_uri"));
			callback.searchParams.set("error", "access_denied");
			callback.searchParams.set("state", params.get("state"));
			return callback.href;
		},
		async fetch(request) {
			requests.push({
				method: request.method,
				url: request.url
			});
			if (request.url === "https://www.googleapis.com/oauth2/v3/certs" && request.method === "GET") return json(200, { keys: [{
				...jwk,
				kid,
				alg: "RS256",
				use: "sig"
			}] });
			if (request.url !== "https://oauth2.googleapis.com/token" || request.method !== "POST") return json(404, { error: "not_found" });
			const form = new URLSearchParams(await request.text());
			const pending = codes.get(form.get("code") ?? "");
			if (form.get("grant_type") !== "authorization_code" || form.get("client_id") !== options.clientId || form.get("client_secret") !== options.clientSecret || !pending || pending.used || form.get("redirect_uri") !== pending.redirect || await pkceChallenge(form.get("code_verifier") ?? "") !== pending.challenge) return json(400, { error: "invalid_grant" });
			pending.used = true;
			const now = Math.floor(Date.now() / 1e3);
			const idToken = await sign({
				iss: "https://accounts.google.com",
				aud: options.clientId,
				azp: options.clientId,
				sub: pending.account.sub,
				email: pending.account.email,
				email_verified: pending.account.emailVerified ?? true,
				nonce: pending.nonce,
				iat: now,
				exp: now + 3600
			});
			return json(200, {
				access_token: randomToken(24),
				token_type: "Bearer",
				expires_in: 3599,
				scope: "openid email",
				id_token: idToken
			});
		}
	};
}
function createRecordingOutbound(routes) {
	const blocked = [];
	return {
		blocked,
		async fetch(request) {
			const route = routes.find((candidate) => candidate.handles(request));
			if (route) return route.fetch(request);
			blocked.push({
				method: request.method,
				url: request.url
			});
			return new Response(null, {
				status: 403,
				headers: { "X-Outbound": "blocked" }
			});
		}
	};
}
export { createMemoryMailSink, createRecordingOutbound, createSimulatedGoogle };
