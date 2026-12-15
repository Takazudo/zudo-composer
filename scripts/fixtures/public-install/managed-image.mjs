import assert from "node:assert/strict";
import { spawnSync, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { startComposerDevServer } from "zudo-composer";
import * as api from "zudo-composer/authoring";
import { renderReviewedHostSite } from "zudo-composer/site-build";
import { loadHostContext } from "zudo-composer/vite";

const workspaceRoot = process.cwd();
const config = join(workspaceRoot, "zudo-composer.config.ts");
const original = await readFile(config, "utf8");
const fixture = original.replace('authoringAuthority: "workspace"', 'authoringAuthority: "workspace", dataDir: "image-stage"');
await writeFile(config, fixture);
try {
  const { composerConfig, pack } = await loadHostContext({ workspaceRoot });
  const assets = await api.createFilesystemAssetStore({ assetsStoreRoot: composerConfig.paths.assets });
  async function upload(fileName, base64) {
    const record = await assets.upload({ fileName, declaredMimeType: "image/png", bytes: Buffer.from(base64, "base64") });
    return { providerId: api.ASSET_PROVIDER_ID, assetId: record.id, versionId: record.document.currentVersionId };
  }
  const originalBytes = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=";
  const nextBytes = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const old = await upload("original.png", originalBytes);
  const next = await upload("next.png", nextBytes);
  const workspaceId = "image-proof";
  const site = api.defineSite({ id: workspaceId, name: "Image proof", componentPack: pack });
  const page = site.page({ id: "home", name: "Home", root: [api.node("proof.banner", { headline: "Studio", src: "" }, {}, "banner")] });
  const model = site.model({ id: "copy", name: "Copy", kind: "single", fields: [
    { key: "title", kind: "text" }, ...["cover", "second", "empty"].map(key => ({ key, kind: "asset-use", use: "image", required: false })),
  ] });
  const use = { ...api.imageUse(old.assetId, "Original alt", { caption: "Keep this" }), asset: old };
  site.entry(model, { id: "intro", values: { title: "Studio", cover: use, second: { ...use, alt: "Independent" } } });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page } });
  const project = site.toSiteProject();
  await api.initializeAuthoringWorkspace({ composerConfig, pack, project, workspaceId });
  await writeFile(config, fixture.replace('authoringAuthority: "workspace"', 'authoringAuthority: "source"'));
  const host = await loadHostContext({ workspaceRoot });
  const active = { composerConfig: host.composerConfig, pack: host.pack, packIdentity: await api.resolveAuthoringPackIdentity(host),
    renderer: await api.resolveAuthoringRendererIdentity(host) };
  const snapshot = await api.captureAuthoringWorkspace(active);
  const policy = { version: 1, workspaceId, project, templatePolicy: {} };
  const { fingerprint } = api.compareSourceStructure({ ...active, snapshot, policy, recovery: "clear" });
  const binding = { workspaceId, principal: "synthetic", grantId: randomUUID(), permissionRevision: "1", preset: "project-authoring" };
  const entry = { providerId: "content-filesystem", modelId: "copy", recordId: "intro" };
  const fieldId = model.fieldId("cover");
  const metadata = { owner: entry, titleSuffix: "", templateId: "home", fields: { title: model.fieldId("title"), ogImage: fieldId } };
  const scope = { ...binding, site: "Studio", pages: [{ path: "/", label: "Home", metadata }], assets: [old, next],
    models: [{ providerId: entry.providerId, modelId: entry.modelId, recordIds: [entry.recordId],
      fieldIds: ["title", "cover", "empty"].map(key => model.fieldId(key)) }] };
  const projectRead = options => api.projectSavedRead({ ...active, snapshot }, { ...scope, ...options });
  const data = await projectRead({});
  assert.equal(data.assets.length, 2);
  assert.equal((await projectRead({ assets: [next] })).entries[0].values[fieldId].state, "withheld");
  assert.equal(data.entries[0].values[model.fieldId("empty")], null);
  assert.equal((await projectRead({ preset: undefined })).entries[0].values[fieldId], undefined);
  assert.doesNotMatch(JSON.stringify(data), /Keep this|Independent|headVersionId|uploaded-assets/);
  const session = randomUUID(), directory = join(workspaceRoot, "..", "image-review");
  await mkdir(directory, { mode: 0o700 });
  let live = true, denied;
  const { server } = await startComposerDevServer({ workspaceRoot, host: "127.0.0.1", port: 0,
    sourceContent: { policy, approvedFingerprint: fingerprint, recovery: async () => "clear" },
    nativeProposalReview: { directory, binding, current: () => live,
      editor: async req => req.headers.cookie === "synthetic=" + session ? "editor" : null,
      reviewPaths: () => ["/"], reviewMetadata: () => metadata,
      permits: (actor, ref, ids) => actor === "editor" && ref.providerId === entry.providerId && ref.modelId === entry.modelId &&
        ref.recordId === entry.recordId && ids.every(id => id === fieldId),
      permitsVersion: (actor, id, ref) => actor === "editor" && ref.versionId !== denied &&
        scope.assets.some(a => a.providerId === ref.providerId && a.assetId === ref.assetId && a.versionId === ref.versionId) } });
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  const grant = { ...binding, profile: "draft", active: true, expiresAt: null, previewOrigin: origin };
  const configure = projection => writeFile(join(workspaceRoot, "composer.mcp.mjs"), [
    "export const authorize = () => (" + JSON.stringify(grant) + ");",
    "export const read = () => (" + JSON.stringify(projection) + ");",
    "export const drafts = { current: authorize, directory: " + JSON.stringify(directory) + " };",
  ].join("\n"));
  await configure(data);
  function call(name, args, error) {
    const input = [{ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", clientInfo: { name: "proof" }, capabilities: {} } },
      { method: "notifications/initialized" }, { id: 2, method: "tools/call", params: { name: "composer_" + name, arguments: args } }];
    const child = spawnSync(process.execPath, [join(workspaceRoot, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "mcp"], {
      cwd: workspaceRoot, encoding: "utf8", timeout: 15000, input: input.map(row => JSON.stringify({ jsonrpc: "2.0", ...row }) + "\n").join(""),
    });
    assert.equal(child.status, 0);
    const result = JSON.parse(child.stdout.trim().split("\n").at(-1)).result.structuredContent;
    assert.equal(result.error?.code, error, name + " " + result.error?.code);
    return result.data;
  }
  let accepted;
  try {
    const source = { revision: snapshot.digest };
    assert.deepEqual(call("assets_list", { source, query: "next" }).items[0].asset, next);
    const row = call("entry_get", { source, entry });
    assert.deepEqual(row.values[fieldId], { asset: old, alt: "Original alt" });
    assert.equal(call("usage_get", { source, target: { asset: old } }).locations[0].kind, "head");
    assert.equal(call("usage_get", { source, target: { asset: next } }).coverage, "unknown");
    for (const decision of ["reject", "accept"]) {
      const { draftId } = call("draft_open", { baseRevision: source.revision, title: "Disposable " + session, operationKey: "managed-" + decision + "-open" });
      const operationKey = "managed-" + decision + "-patch";
      const change = { kind: "entry.update", entry, expectedEntryGeneration: row.record.generation,
        fields: [{ op: "set", fieldId, value: { asset: next, alt: "" } }] };
      const patch = { draftId, operationKey, expectedGeneration: 0, changes: [change] };
      call("draft_patch", { ...patch, changes: [{ ...change, expectedEntryGeneration: row.record.generation + 1 }] }, "conflict");
      call("draft_patch", patch);
      assert.equal(call("receipt_get", { operationKey }).draft.draftId, draftId);
      assert.equal(call("draft_patch", patch).draft.generation, 1);
      const url = origin + "/review/" + draftId;
      const headers = { cookie: "synthetic=" + session, origin, "sec-fetch-site": "same-origin" };
      const submit = () => fetch(url, { method: "POST", redirect: "manual", headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
        body: "generation=1&decision=" + decision });
      for (denied of [old.versionId, next.versionId]) {
        assert.equal((await fetch(url, { headers })).status, 403);
        assert.equal((await submit()).status, 403);
      }
      denied = undefined;
      live = false;
      assert.equal((await submit()).status, 403);
      live = true;
      const response = await fetch(url, { headers });
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.ok(html.includes(old.versionId) && html.includes(next.versionId) && html.includes("Original alt"));
      assert.doesNotMatch(html, /Keep this|Independent|uploaded-assets|Unavailable/);
      if (process.argv[3]) await promisify(execFile)(process.execPath, [process.argv[3], origin, url, session, "managed-" + decision, next.versionId, old.versionId]);
      else assert.equal((await submit()).status, 303);
      if (decision === "accept") accepted = { draftId, operationKey, patch };
      assert.equal(call("draft_get", { draftId }).draft.state, decision === "accept" ? "accepted" : "closed");
      assert.equal((await submit()).status, 403);
    }
  } finally { await server.close(); }
  const after = await api.captureAuthoringWorkspace(active);
  const expected = globalThis.structuredClone(snapshot.project.providers.content);
  expected[0].entries[0].values[fieldId] = { ...use, asset: next, alt: "" };
  const actual = after.project.providers.content[0].entries[0];
  assert.deepEqual(actual.values, expected[0].entries[0].values);
  assert.equal(actual.generation, expected[0].entries[0].generation + 1);
  await configure(await api.projectSavedRead({ ...active, snapshot: after }, scope));
  assert.equal(call("receipt_get", { operationKey: accepted.operationKey }).draft.draftId, accepted.draftId);
  assert.equal(call("draft_patch", accepted.patch).draft.generation, 1);
  assert.deepEqual(call("entry_get", { source: { revision: after.digest }, entry }).values[fieldId], { asset: next, alt: "" });
  const renderer = await import("public-entry-host/renderer");
  async function render(capture) {
    const built = await renderReviewedHostSite({ ...active, host: renderer, snapshot: capture, approvedDigest: capture.digest });
    return built.documents[0].html;
  }
  const originalHtml = await render(snapshot);
  const changedHtml = await render(after);
  assert.ok(originalHtml.includes(old.versionId) && originalHtml.includes('alt="Independent"'));
  assert.equal(changedHtml, originalHtml.replace(old.versionId, next.versionId).replace('alt="Original alt"', 'alt=""'));
  assert.equal((await api.captureAuthoringWorkspace(active)).digest, after.digest);
  console.log("Managed image proposal passed through installed stdio and native review.");
  if (process.argv[4]) {
    const media = join(composerConfig.paths.publicAssets, "..", "media");
    await mkdir(media, { recursive: true });
    await writeFile(join(media, "source-only.png"), Buffer.from(nextBytes, "base64"), { flag: "wx" });
    const twin = await upload("twin.png", originalBytes);
    assert.equal(twin.versionId, old.versionId);
    assert.notEqual(twin.assetId, old.assetId);
    const before = await api.captureAuthoringWorkspace(active);
    const sourceContent = { policy, approvedFingerprint: fingerprint, recovery: async () => "clear" };
    const unavailable = [{ ...next, assetId: "source-only" }, { ...next, providerId: "other" }];
    const catalog = await api.projectSavedRead({ ...active, snapshot: before }, { ...scope, assets: [old, next, twin, ...unavailable] });
    assert.equal(catalog.assets.length, 3);
    for (const ref of [old, next, twin]) {
      const item = catalog.assets.find(row => row.asset.assetId === ref.assetId);
      assert.deepEqual(item.asset, ref);
      assert.equal(item.kind, "managed");
      assert.equal(item.selectable, true);
    }
    for (const asset of unavailable) {
      await assert.rejects(assets.pinManifest([asset]));
      await assert.rejects(api.saveSourceContent({ ...active, ...sourceContent }, {
        entry, expected: String(before.tokens.content), operationKey: randomUUID(), clear: [],
        values: { [fieldId]: { ...actual.values[fieldId], asset } },
      }));
    }
    for (const foreign of [{ ...entry, providerId: "other" }, { ...entry, modelId: "other" }]) {
      await assert.rejects(api.saveSourceContent({ ...active, ...sourceContent }, {
        entry: foreign, expected: String(before.tokens.content), operationKey: randomUUID(), clear: [],
        values: { [fieldId]: { ...actual.values[fieldId], asset: old } },
      }));
    }
    assert.equal((await api.captureAuthoringWorkspace(active)).digest, before.digest);
    const { server: pickerServer } = await startComposerDevServer({ workspaceRoot, host: "127.0.0.1", port: 0, sourceContent });
    try {
      const query = new globalThis.URLSearchParams({ provider: entry.providerId, model: entry.modelId, entry: entry.recordId });
      const url = "http://127.0.0.1:" + pickerServer.httpServer.address().port + "/content?" + query;
      await promisify(execFile)(process.execPath, [process.argv[4], url, next.assetId, next.versionId]);
    } finally { await pickerServer.close(); }
    const picked = await api.captureAuthoringWorkspace(active);
    const pickedEntry = picked.project.providers.content[0].entries[0];
    assert.deepEqual(pickedEntry.values, { ...actual.values, [fieldId]: { ...actual.values[fieldId], asset: old } });
    assert.equal(pickedEntry.generation, actual.generation + 1);
    // Replacing the twin retained its bytes but retired its old head. A pin
    // remains readable without authorizing a new selection at that version.
    const stale = await api.projectSavedRead({ ...active, snapshot: picked }, { ...scope, assets: [twin] });
    assert.deepEqual(stale.assets[0].asset, twin);
    assert.equal(stale.assets[0].selectable, false);
    await assert.rejects(api.saveSourceContent({ ...active, ...sourceContent }, {
      entry, expected: String(picked.tokens.content), operationKey: randomUUID(), clear: [],
      values: { [fieldId]: { ...pickedEntry.values[fieldId], asset: twin } },
    }), /current managed asset/);
    assert.equal((await api.captureAuthoringWorkspace(active)).digest, picked.digest);
    console.log("Installed source file exclusion, stale retry and exact image selection passed.");
  }
} finally { await writeFile(config, original); }
