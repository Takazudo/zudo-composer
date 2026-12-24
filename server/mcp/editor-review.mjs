import { createHash } from "node:crypto";

const styles = [
  ":root{color-scheme:light dark;--bg:light-dark(#fafafa,#161616);--fg:light-dark(#1d1d1f,#ececec);--muted:light-dark(#5f6368,#a6a6a6);",
  "--line:light-dark(#d9d9de,#3a3a3e);--panel:light-dark(#fff,#1f1f22);--accent:light-dark(#1f5fbf,#8ab4f8);--on-accent:light-dark(#fff,#0b1d3a);",
  "--warn-bg:light-dark(#fff4e5,#3a2a12);--warn-fg:light-dark(#7a4100,#ffd08a)}",
  "*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 system-ui,-apple-system,'Segoe UI',sans-serif}",
  "main{max-width:52rem;margin:0 auto;padding:2rem 1.25rem 3rem;overflow-wrap:anywhere}",
  "h1{margin:0;font-size:.8rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}",
  "h2{margin:.25rem 0 .5rem;font-size:1.5rem;line-height:1.25}h3{margin:2rem 0 .75rem;font-size:1rem}",
  "h4{margin:0 0 .25rem;font-size:.95rem;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}",
  ".meta{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:center;margin:0;color:var(--muted);font-size:.875rem}",
  "[role=status]{margin:0;padding:.125rem .625rem;border:1px solid var(--line);border-radius:999px;color:var(--fg);font-weight:600}",
  "section{margin:0 0 1rem;padding:1rem 1.25rem;border:1px solid var(--line);background:var(--panel)}",
  ".entry{margin:0 0 .75rem;color:var(--muted);font-size:.8125rem}",
  "dl{display:grid;grid-template-columns:6.5rem minmax(0,1fr);gap:.5rem 1rem;margin:0}dt{color:var(--muted);font-size:.875rem}",
  "dd{margin:0;white-space:pre-wrap}.empty{color:var(--muted);font-style:italic}",
  ".asset{display:flex;gap:.75rem;align-items:flex-start;white-space:normal}.asset img{width:4.5rem;height:4.5rem;object-fit:contain;",
  "border:1px solid var(--line);background:repeating-conic-gradient(var(--line) 0 25%,transparent 0 50%) 0 0/12px 12px;image-rendering:auto}",
  ".asset p{margin:0}.asset .small{color:var(--muted);font-size:.8125rem}",
  ".usage{margin:1rem 0 0;color:var(--muted);font-size:.875rem}ul{margin:.25rem 0 0;padding-left:1.25rem}",
  ".note{margin:0 0 1rem;padding:.625rem .875rem;background:var(--warn-bg);color:var(--warn-fg)}",
  "pre{margin:0;white-space:pre-wrap;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}",
  "form{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.5rem}",
  "button{font:inherit;font-weight:600;padding:.55rem 1.1rem;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--fg);cursor:pointer}",
  "button[value=accept]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}",
  "button:disabled{opacity:.45;cursor:not-allowed}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}",
  "@media (max-width:30rem){dl{grid-template-columns:1fr;gap:.125rem}dd{margin-bottom:.5rem}}",
].join("");
const styleHash = createHash("sha256").update(styles).digest("base64");

// Only the host can resolve an authenticated editor session. No MCP credentials
// or decision parameters from a review link are accepted as authorization.
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const assetKey = asset => JSON.stringify([asset.providerId, asset.assetId, asset.versionId]);
const PREVIEW = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/;

function acceptable(view) {
  return !view.stale && view.changes.length && !view.images.length && !view.context?.diagnostics.length;
}

function size(bytes) {
  return bytes < 1024 ? `${bytes} bytes` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

// Show a value the way a person reads it: text as text, an image use as a picture.
function display(item, assets) {
  if (item === null || item === undefined) return `<span class="empty">Not set</span>`;
  if (typeof item === "string") return item === "" ? `<span class="empty">Empty</span>` : escape(item);
  if (typeof item === "number" || typeof item === "boolean") return escape(item);
  if (item && typeof item === "object" && item.asset && typeof item.asset === "object") {
    const shown = assets.get(assetKey(item.asset));
    const alt = typeof item.alt === "string" ? item.alt : null;
    const picture = shown?.preview && PREVIEW.test(shown.preview) ? `<img src="${escape(shown.preview)}" alt="${escape(alt ?? "")}">` : "";
    return `<div class="asset">${picture}<div><p>${escape(shown?.fileName ?? item.asset.assetId)}</p>` +
      (shown ? `<p class="small">${escape(shown.mime)} · ${escape(size(shown.byteLength))}</p>` : "") +
      `<p class="small">Alt text: ${alt === null ? "kept from the current value" : alt === "" ? "empty" : escape(alt)}</p>` +
      `<p class="small">Version ${escape(item.asset.versionId)}</p></div></div>`;
  }
  return `<pre>${escape(JSON.stringify(item, null, 2))}</pre>`;
}

function comparison(view) {
  if (!view.context) return `<pre>${escape(JSON.stringify(view.changes, null, 2))}</pre>` +
    (view.images.length ? "<p>Staged images require separate review.</p>" : "");
  const assets = new Map((view.context.assets ?? []).map(item => [assetKey(item.asset), item]));
  const changes = view.changes.map(({ entry, fieldId, before, after, kind }, index) => {
    const { available, current, usages } = view.context.fields[index];
    const pages = new Set(usages.map(use => use.path));
    const usage = usages.length
      ? `<p class="usage">Visible pages ${pages.size} · Locations ${usages.length} · Partial coverage</p>
      <ul>${usages.map(use => `<li>${escape(use.path)} · ${escape(use.label)}</li>`).join("")}</ul>`
      : `<p class="usage">No visible locations found. Coverage is partial, so other uses may exist.</p>`;
    return `<section><h4>${escape(fieldId)}</h4><p class="entry">${escape(entry.providerId)} / ${escape(entry.modelId)} / ${escape(entry.recordId)}</p>
      <dl><dt>Base</dt><dd>${display(before, assets)}</dd><dt>Current</dt><dd>${available ? display(current, assets) : `<span class="empty">Unavailable</span>`}</dd>
      <dt>Proposed</dt><dd>${kind === "clear" ? `<span class="empty">Clear field</span>` : display(after, assets)}</dd></dl>
      ${usage}</section>`;
  });
  const images = view.images.map(({ fileName, mime, byteLength, asset, sha256 }) =>
    `<section><h4>${escape(fileName)}</h4><p>${escape(mime)} · ${escape(byteLength)} bytes</p>
    <p>Staged asset ${escape(asset.assetId)}</p><p>Version ${escape(asset.versionId)}</p><p>SHA-256 ${escape(sha256)}</p></section>`);
  return [...view.context.diagnostics.map(text => `<p class="note">${escape(text)}</p>`), ...changes, ...images].join("");
}

export function editorReview(resolveEditor) {
  return async (req, res, next) => {
    const match = /^\/review\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(req.url);
    if (!match) return next();
    const id = match[1];
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", `default-src 'none'; style-src 'sha256-${styleHash}'; img-src data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'`);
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
        <h2>${escape(view.title)}</h2><div class="meta"><p role="status">${escape(view.state)}${view.stale && editable ? " · Source changed" : ""}</p>
        <p>Generation ${escape(view.generation)}</p></div>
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
