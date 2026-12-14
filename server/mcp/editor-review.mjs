import { createHash } from "node:crypto";

const styles = "main{overflow-wrap:anywhere}dd{white-space:pre-wrap}pre{white-space:pre-wrap}";
const styleHash = createHash("sha256").update(styles).digest("base64");

// Only the host can resolve an authenticated editor session. No MCP credentials
// or decision parameters from a review link are accepted as authorization.
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function acceptable(view) {
  return !view.stale && view.changes.length && !view.images.length && !view.context?.diagnostics.length;
}

function comparison(view) {
  if (!view.context) return `<pre>${escape(JSON.stringify(view.changes, null, 2))}</pre>` +
    (view.images.length ? "<p>Staged images require separate review.</p>" : "");
  const value = item => escape(JSON.stringify(item));
  const changes = view.changes.map(({ entry, fieldId, before, after, kind }, index) => {
    const { available, current, usages } = view.context.fields[index];
    const pages = new Set(usages.map(use => use.path));
    return `<section><h4>${escape(fieldId)}</h4><p>${escape(entry.providerId)} / ${escape(entry.modelId)} / ${escape(entry.recordId)}</p>
      <dl><dt>Base</dt><dd>${value(before)}</dd><dt>Current</dt><dd>${available ? value(current) : "Unavailable"}</dd>
      <dt>Proposed</dt><dd>${kind === "clear" ? "Clear field" : value(after)}</dd></dl>
      <p>Visible pages ${pages.size} · Locations ${usages.length} · Partial coverage</p>
      <ul>${usages.map(use => `<li>${escape(use.path)} · ${escape(use.label)}</li>`).join("")}</ul></section>`;
  });
  const images = view.images.map(({ fileName, mime, byteLength, asset, sha256 }) =>
    `<section><h4>${escape(fileName)}</h4><p>${escape(mime)} · ${escape(byteLength)} bytes</p>
    <p>Staged asset ${escape(asset.assetId)}</p><p>Version ${escape(asset.versionId)}</p><p>SHA-256 ${escape(sha256)}</p></section>`);
  return [...view.context.diagnostics.map(text => `<p>${escape(text)}</p>`), ...changes, ...images].join("");
}

export function editorReview(resolveEditor) {
  return async (req, res, next) => {
    const match = /^\/review\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(req.url);
    if (!match) return next();
    const id = match[1];
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", `default-src 'none'; style-src 'sha256-${styleHash}'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'`);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const unavailable = () => { res.statusCode = 403; res.end("Review unavailable. Reopen the proposal in your editor session."); };
    const host = req.headers.host;
    if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) ||
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) ||
        !["GET", "POST"].includes(req.method)) return unavailable();
    try {
      if (req.method === "POST") {
        if (req.headers.origin !== "http://" + host || req.headers["sec-fetch-site"] !== "same-origin" ||
            req.headers["content-type"] !== "application/x-www-form-urlencoded") return unavailable();
        let body = "";
        for await (const chunk of req) {
          if (body.length + chunk.length > 128) return unavailable();
          body += chunk;
        }
        const form = /^generation=(\d{1,15})&decision=(accept|reject)$/.exec(body);
        if (!form) return unavailable();
        const editor = await resolveEditor(req, id);
        if (!editor) return unavailable();
        const current = await editor.inspect(id);
        if (current.state !== "open" || current.generation !== Number(form[1]) ||
            (form[2] === "accept" && !acceptable(current))) return unavailable();
        // The service rechecks authorization and generation at the atomic decision.
        await editor.decide(id, current.generation, form[2]);
        res.writeHead(303, { location: "/review/" + id });
        return res.end();
      }
      const editor = await resolveEditor(req, id);
      if (!editor) return unavailable();
      const view = await editor.inspect(id);
      const editable = view.state === "open";
      const accept = editable && acceptable(view);
      res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1">
        <style>${styles}</style><title>Review proposal · Composer</title><main><h1>Review proposal</h1>
        <h2>${escape(view.title)}</h2><p>Generation ${escape(view.generation)}</p>
        <p role="status">${escape(view.state)}${view.stale && editable ? " · Source changed" : ""}</p>
        <h3>Proposed changes</h3>${comparison(view)}
        ${editable ? `<form method="post"><input type="hidden" name="generation" value="${escape(view.generation)}">
          <button type="submit" name="decision" value="reject">Reject proposal</button>
          <button type="submit" name="decision" value="accept" ${accept ? "" : "disabled"}>Accept proposal</button></form>` : ""}
        </main></html>`);
    } catch { unavailable(); }
  };
}

// Resolve each request against independent host authentication. Hold the server's
// lease for one action only, never for the duration of human consideration.
export function nativeEditorReview(options, run) {
  return async (request, id) => {
    const actor = await options.editor(request, id);
    if (!actor || options.current() !== true) return null;
    const { workspaceId, principal, grantId, permissionRevision } = options.binding;
    const binding = { workspaceId, principal, grantId, permissionRevision, ...(options.binding.preset && { preset: options.binding.preset }) };
    const current = () => options.current() === true && Object.keys(binding).every(key => binding[key] === options.binding[key]);
    const editor = async target => target === id && current() && await options.editor(request, id) === actor ? actor : null;
    const execute = action => run(async source => {
      if (source.policy.workspaceId !== workspaceId || !await editor(id)) throw new Error("access_denied");
      const { proposals } = await import("./proposals.mjs");
      const { nativeReview } = await import("./review.mjs");
      const store = proposals(options.directory, binding, current);
      try {
        const service = await nativeReview(store, { editor, workspaceId, reviewMetadata: options.reviewMetadata,
          permitsVersion: (user, draftId, ref) => user === actor && draftId === id && binding.preset === "project-authoring" &&
            current() && options.permitsVersion?.(user, draftId, ref) === true,
          reviewPaths: options.reviewPaths, permitsImage: options.permitsImage, source: { ...source,
          permits: (user, entry, fields) => user === actor && current() && options.permits(user, entry, fields) === true,
        } });
        return await action(service);
      } finally { store.close(); }
    });
    return {
      inspect: target => execute(service => service.inspect(target)),
      decide: (target, generation, decision) => execute(service => service.decide(target, generation, decision)),
    };
  };
}
