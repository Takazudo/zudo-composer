// Loopback-only dev Worker for Artifacts sync proofs. It runs on Miniflare's
// local Artifacts simulator (no account, no `remote`), creates the proof
// repository and mints short-lived repository tokens:
//   POST /repos { name }                   -> { name, remote }
//   POST /token { namespace, name, scope } -> { token, expiresAt }
// A deployed token issuer is the host operator's own Worker; this file is not one.
const json = (value, status = 200) => Response.json(value, { status });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "method" }, 405);
    let body;
    try { body = await request.json(); } catch { return json({ error: "json" }, 400); }
    if (typeof body?.name !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(body.name)) return json({ error: "name" }, 400);
    try {
      if (url.pathname === "/repos") {
        try {
          const created = await env.ARTIFACTS.create(body.name);
          return json({ name: created.name, remote: created.remote });
        } catch (error) {
          if (!String(error?.code ?? error?.message ?? error).includes("ALREADY_EXISTS")) throw error;
          const info = await (await env.ARTIFACTS.get(body.name)).info();
          return json({ name: info.name, remote: info.remote });
        }
      }
      if (url.pathname === "/token") {
        if (body.scope !== "read" && body.scope !== "write") return json({ error: "scope" }, 400);
        const token = await (await env.ARTIFACTS.get(body.name)).createToken(body.scope, 600);
        return json({ token: token.plaintext, expiresAt: token.expiresAt });
      }
      return json({ error: "not-found" }, 404);
    } catch (error) {
      return json({ error: String(error?.code ?? "failed") }, 500);
    }
  },
};
