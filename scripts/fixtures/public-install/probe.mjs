import { checkRenderCapability } from "zudo-composer/config";
import { inspectComposerInstallation, startComposerDevServer } from "zudo-composer";
import assert from "node:assert/strict";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { TextEncoder } from "node:util";
import * as authoring from "zudo-composer/authoring";
import * as hostDocument from "zudo-composer/host-document";
import * as editing from "zudo-composer/editing";
import * as siteBuild from "zudo-composer/site-build";
import * as artifactsSync from "zudo-composer/artifacts-sync";
import { loadHostContext } from "zudo-composer/vite";

assert.deepEqual(Object.keys(authoring).sort(), ["ASSET_PROVIDER_ID", "COMPOSITION_PROVIDER_ID", "CONTENT_PROVIDER_ID", "DEFAULT_TIMESTAMP", "MAPPING_PROVIDER_ID", "SITEMAP_PROVIDER_ID", "assetAuthoringUrl", "assetMimeTypeForExtension", "authoringWorkspaceRecovery", "canonicalStringifyJson", "captureAuthoringWorkspace", "compareSourceStructure", "createFilesystemAssetStore", "createSourceEntry", "defineSite", "entryRef", "hostDocumentTargets", "imageUse", "initializeAuthoringWorkspace", "isAuthoringWorkspaceSnapshotCurrent", "isAuthoringWorkspaceSourceCurrent", "listSourceTrash", "localTrashAuthorizer", "node", "openSiteProjectSource", "projectSavedRead", "readSourceReceipt", "renderHostDocument", "resolveAuthoringPackIdentity", "resolveAuthoringRendererIdentity", "restoreSourceEntry", "restoreSourceRevision", "reviewSourceFields", "saveSourceContent", "slugify", "sourceCreationLimits", "trashSourceAsset", "trashSourceEntry", "unpublishSourceEntry", "validateSiteProject"]);
assert.deepEqual(Object.keys(editing), ["createEditingService"]);
assert.deepEqual(Object.keys(hostDocument).sort(), ["createPackDocumentRenderer", "renderPackDocument"]);
assert.equal(typeof editing.createEditingService, "function");
assert.equal(typeof authoring.initializeAuthoringWorkspace, "function");
assert.deepEqual(Object.keys(siteBuild).sort(), ["SITE_HEADERS", "SITE_MANIFEST", "compileAuthoringWorkspaceSnapshot", "compileStaticSite", "createSiteManifest", "renderReviewedHostSite", "siteHeaders", "verifySiteStaticArtifact"]);
assert.equal(authoring.assetAuthoringUrl("proof"), "/uploaded-assets/asset-proof");
assert.equal(authoring.assetMimeTypeForExtension("PDF"), "application/pdf");
assert.equal(authoring.canonicalStringifyJson({ z: 1, a: [2] }), '{"a":[2],"z":1}\n');
assert.deepEqual(authoring.imageUse("proof", "Proof image"), { kind: "image", asset: { providerId: authoring.ASSET_PROVIDER_ID, assetId: "proof" }, alt: "Proof image", decorative: false, caption: "" });

assert.deepEqual(inspectComposerInstallation(), { status: "ready" });
const { composerConfig, pack, packIdentity, workspaceRoot } = await loadHostContext({ workspaceRoot: process.cwd() });
assert.equal(workspaceRoot, process.cwd());
assert.deepEqual(checkRenderCapability(composerConfig.hostDocument, "overlay"), { status: "unavailable", reason: "undeclared" });
assert.equal(packIdentity.packageRoot, process.cwd());
assert.equal(packIdentity.specifier, "public-entry-host/components");
const assetsStoreRoot = join(workspaceRoot, "cms/assets");
const store = await authoring.createFilesystemAssetStore({ assetsStoreRoot });
const record = await store.upload({ fileName: "proof.txt", declaredMimeType: "text/plain", bytes: new TextEncoder().encode("Installed authoring") });
assert.equal((await store.snapshot()).records[0].id, record.id);
assert.equal((await (await authoring.createFilesystemAssetStore({ assetsStoreRoot })).snapshot()).records[0].id, record.id);

const catalog = JSON.parse(await readFile(join(composerConfig.paths.assets, "catalog.json"), "utf8"));
assert.deepEqual(catalog.records.map((r) => ({ fileName: r.document.fileName, url: authoring.assetAuthoringUrl(r.id) })), [{ fileName: "proof.txt", url: authoring.assetAuthoringUrl(record.id) }]);
assert.equal(authoring.slugify("Packed site"), "packed-site");
// Public selected-entry metadata source and collection pins survive packed installation.
const identitySite = authoring.defineSite({ id: "identity-proof", name: "Identity proof", componentPack: pack });
const identityModel = identitySite.model({ name: "Courses", kind: "collection", fields: [{ key: "label", kind: "text" }, { key: "slug", kind: "slug" }] });
const identityEntry = identitySite.entry(identityModel, { id: "stable-course", values: { label: "Consultation", slug: "consultation" } });
identitySite.entry(identityModel, { id: "other-course", values: { label: "Another course", slug: "other" } });
const identityPage = identitySite.page({ name: "Identity card", root: [authoring.node("proof.banner", { headline: "Static" }, {}, "identity-banner")] });
const identityMapping = identitySite.mapping({ name: "Identity mapping", model: identityModel, composition: identityPage,
  mode: { kind: "collection", pins: [authoring.entryRef(identityEntry)], sort: [{ field: "label", direction: "asc" }], limit: 1 },
  bindings: [{ source: { kind: "entry-id" }, nodeId: "identity-banner", prop: "headline" }] });
identitySite.sitemap({ name: "Identity sitemap", root: { title: "Identity", page: identityPage, children: [{ title: "Courses", slug: "courses", mapping: identityMapping, route: "entry-field", field: "slug" }] } });
const identityProject = identitySite.toSiteProject();
assert.deepEqual(identityMapping.record.document.bindings[0], { id: "identity-mapping-entry-id-headline", source: { kind: "entry-id" }, target: { nodeId: "identity-banner", prop: "headline" }, transform: { kind: "identity" } });
assert.deepEqual(identityMapping.record.document.mode.query.pins, [authoring.entryRef(identityEntry)]);
assert.equal(authoring.validateSiteProject(identityProject, { componentPack: pack.manifest }).ok, true);
const identityPath = join(workspaceRoot, "identity-project.json");
await writeFile(identityPath, authoring.canonicalStringifyJson(identityProject));
const identityCompiled = await siteBuild.compileStaticSite({ projectPath: identityPath, pack, assetsStoreRoot });
assert.deepEqual(identityCompiled.build.routes.map(({ pathname }) => pathname), ["/", "/courses/consultation"]);
assert.equal(identityCompiled.build.routes[1].composition.document.root[0].props.headline, "stable-course");
const savedIdentityEntry = identityProject.providers.content[0].entries.find(({ id }) => id === identityEntry.id);
savedIdentityEntry.values[identityModel.fieldId("label")] = "ZZ renamed consultation";
identityProject.providers.content[0].entries.reverse();
await writeFile(identityPath, authoring.canonicalStringifyJson(identityProject));
const reorderedIdentity = await siteBuild.compileStaticSite({ projectPath: identityPath, pack, assetsStoreRoot });
assert.deepEqual(reorderedIdentity.build.routes.map(({ pathname }) => pathname), ["/", "/courses/consultation"]);
assert.equal(reorderedIdentity.build.routes[1].composition.document.root[0].props.headline, "stable-course");
identityProject.providers.content[0].entries = identityProject.providers.content[0].entries.filter(({ id }) => id !== identityEntry.id);
await writeFile(identityPath, authoring.canonicalStringifyJson(identityProject));
await assert.rejects(siteBuild.compileStaticSite({ projectPath: identityPath, pack, assetsStoreRoot }), /Pinned Entry.*was not found/);

const site = authoring.defineSite({ id: "installed-proof", name: "Installed proof", componentPack: pack });
const home = site.page({ id: "home", name: "Home", root: [authoring.node("proof.banner", { headline: "Packed site", src: authoring.assetAuthoringUrl(record.id) }, {}, "banner")] });
const copyModel = site.model({ id: "copy", name: "Copy", kind: "single", fields: [{ key: "label", kind: "text" }, { key: "guide", kind: "asset-use", use: "download" }] });
site.model({ id: "zz-notes", name: "Studio notes", kind: "collection", fields: [{ key: "title", kind: "text" }] });
site.entry(copyModel, { id: "welcome", values: { label: "Original", guide: {
  kind: "download", asset: { providerId: authoring.ASSET_PROVIDER_ID, assetId: record.id },
  label: "Studio guide", showSize: true, showType: true,
} } });
const copyMapping = site.mapping({ name: "Welcome copy", model: copyModel, composition: home,
  bindings: [{ field: "label", nodeId: "banner", prop: "headline" }] });
site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", mapping: copyMapping, route: "single" } });
const project = site.toSiteProject();
assert.equal(home.record.createdAt, authoring.DEFAULT_TIMESTAMP);
const validation = authoring.validateSiteProject(project, { componentPack: pack.manifest });
assert.equal(validation.ok, true, JSON.stringify(validation.diagnostics));
assert.equal(authoring.validateSiteProject({}, { componentPack: pack.manifest }).ok, false);
const projectPath = join(workspaceRoot, "site-project.json");
await writeFile(projectPath, authoring.canonicalStringifyJson(project));
const compiled = await siteBuild.compileStaticSite({ projectPath, pack, assetsStoreRoot });
assert.deepEqual(compiled.build.routes.map(({ pathname }) => pathname), ["/"]);
assert.equal(compiled.project.id, project.id);
assert.match(compiled.projectSourceRevision, /^[a-f0-9]{64}$/);

// Offline, disposable native workspace: use only installed public exports.
await authoring.initializeAuthoringWorkspace({ composerConfig, pack, project, workspaceId: "installed-native-proof" });
const captureOptions = { composerConfig, pack,
  packIdentity: await authoring.resolveAuthoringPackIdentity({ composerConfig, pack, packIdentity }),
  renderer: await authoring.resolveAuthoringRendererIdentity({ composerConfig }),
};
const nativeSnapshot = await authoring.captureAuthoringWorkspace(captureOptions);
assert.equal(nativeSnapshot.workspaceId, "installed-native-proof");
assert.equal(await authoring.isAuthoringWorkspaceSnapshotCurrent(captureOptions, nativeSnapshot), true);
assert.equal(await authoring.isAuthoringWorkspaceSourceCurrent({ composerConfig, pack }, nativeSnapshot), true);
const upgradedRuntime = { ...captureOptions, renderer: { ...captureOptions.renderer, version: "migration-next" } };
assert.equal(await authoring.isAuthoringWorkspaceSourceCurrent(upgradedRuntime, nativeSnapshot), true);
await assert.rejects(authoring.isAuthoringWorkspaceSnapshotCurrent(upgradedRuntime, nativeSnapshot), /identity mismatch/);
const exact = await siteBuild.compileAuthoringWorkspaceSnapshot({ ...captureOptions, snapshot: JSON.parse(JSON.stringify(nativeSnapshot)) });
assert.deepEqual(exact.build.routes.map(({ pathname }) => pathname), ["/"]);
assert.deepEqual(exact.project, nativeSnapshot.project);
const route = exact.build.routes[0];
assert.equal(authoring.hostDocumentTargets(route)[0].nodeId, "banner");
const hostRenderer = await import("public-entry-host/renderer");
const preview = await authoring.renderHostDocument(hostRenderer, route, {
  workspaceId: nativeSnapshot.workspaceId, revision: nativeSnapshot.digest, pathname: route.pathname,
  packId: pack.manifest.packId, packVersion: pack.manifest.packVersion,
  rendererId: captureOptions.renderer.id, rendererVersion: captureOptions.renderer.version, rendererDigest: captureOptions.renderer.digest,
}, exact.project, undefined, nativeSnapshot.assets.lock.pins);
assert.equal(preview.identity.revision, nativeSnapshot.digest);
assert.ok(preview.html.includes("zudo-host-document-v1"));
assert.ok(preview.html.includes("<title>Original | Studio</title>"));
assert.ok(preview.html.includes('<meta property="og:title" content="Original | Studio">'));
assert.deepEqual(preview.targets, authoring.hostDocumentTargets(route));
// Record the complete visitor output before any private edits or asset replacement.
const approvedSite = await siteBuild.renderReviewedHostSite({
  ...captureOptions, host: hostRenderer, approvedDigest: nativeSnapshot.digest, snapshot: nativeSnapshot,
});
const head = html => html.match(/<head>.*?<\/head>/s)?.[0];
assert.match(head(preview.html), /property="og:image"/);
assert.equal(head(approvedSite.documents[0].html), head(preview.html));
const tampered = globalThis.structuredClone(nativeSnapshot); tampered.project.name = "Not reviewed";
await assert.rejects(siteBuild.compileAuthoringWorkspaceSnapshot({ ...captureOptions, snapshot: tampered }), /digest mismatch/);

const policy = { version: 1, workspaceId: nativeSnapshot.workspaceId, project, templatePolicy: { privateSetting: "never-forward",
  pageMetadata: [{ sitemapProviderId: project.providers.sitemaps[0].id, sitemapId: "main", pageId: "home", templateId: "standard",
    providerId: project.providers.content[0].id, modelId: "copy", recordId: "welcome", title: copyModel.fieldId("label"), publicSocialImage: "https://studio.example/media/studio.png", suffix: " | Studio" }] } };
const comparison = authoring.compareSourceStructure({ ...captureOptions, policy, snapshot: nativeSnapshot, recovery: "clear" });
assert.equal(comparison.status, "equivalent");
// The installed host stays stopped. Exercise conversion only on a detached stage.
const originalRoot = join(workspaceRoot, "cms");
const stageRoot = join(workspaceRoot, "disposable-stage");
async function inventory(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = {};
  for (const item of entries) {
    assert.ok(!item.isSymbolicLink());
    const path = join(item.parentPath, item.name);
    if (item.isFile()) files[relative(root, path)] = await readFile(path);
  }
  return files;
}
const originalBytes = await inventory(originalRoot);
await cp(originalRoot, stageRoot, { recursive: true, force: false, errorOnExist: true });
const paths = { ...composerConfig.paths };
for (const domain of ["data", "compositions", "content", "mappings", "sitemaps", "assets"]) {
  const suffix = relative(originalRoot, paths[domain]);
  assert.ok(!suffix.startsWith(".."));
  paths[domain] = join(stageRoot, suffix);
}
const sourceHost = { ...captureOptions, composerConfig: { ...composerConfig, paths },
  policy, approvedFingerprint: comparison.fingerprint, recovery: async () => "clear" };
const content = project.providers.content[0];
const field = copyModel.fieldId("label");
const edit = { entry: { providerId: content.id, modelId: content.models[0].id, recordId: content.entries[0].id },
  operationKey: "installed-copy-save", expected: String(nativeSnapshot.tokens.content), values: { [field]: "Updated" }, clear: [] };
await assert.rejects(authoring.saveSourceContent({ ...sourceHost, recovery: async () => "unknown" }, edit), /recovery/);
assert.equal(await authoring.isAuthoringWorkspaceSnapshotCurrent(captureOptions, nativeSnapshot), true);
const divergent = globalThis.structuredClone(policy);
divergent.project.providers.sitemaps[0].records[0].document.root[0].title = "Unreviewed";
await assert.rejects(authoring.saveSourceContent({ ...sourceHost, policy: divergent }, edit), /structure/);
assert.deepEqual(await inventory(stageRoot), originalBytes);
const receipt = await authoring.saveSourceContent(sourceHost, edit);
assert.deepEqual(await authoring.saveSourceContent(sourceHost, edit), receipt);
const reopened = await authoring.captureAuthoringWorkspace(sourceHost);
assert.equal(reopened.project.providers.content[0].entries[0].values[field], "Updated");
assert.equal(authoring.compareSourceStructure({ ...sourceHost, snapshot: reopened, recovery: "clear" }).status, "content-only");

// Rolling back selects the untouched original, with its original history and tokens.
assert.deepEqual(await inventory(originalRoot), originalBytes);
assert.deepEqual(await authoring.captureAuthoringWorkspace(captureOptions), nativeSnapshot);

// Exercise the same scoped HTTP operation used by the installed Content editor.
const configFile = join(workspaceRoot, "zudo-composer.config.ts");
const originalConfig = await readFile(configFile, "utf8");
await writeFile(configFile, originalConfig.replace('rendererVersion: "1"', 'rendererVersion: "1", capabilities: { version: 1, preview: "overlay", metadata: true, occurrences: true }').replace('defineComposerConfig({ ', 'defineComposerConfig({ dataDir: "disposable-stage", '));
try {
  const context = await loadHostContext({ workspaceRoot });
  const active = { composerConfig: context.composerConfig, pack: context.pack,
    packIdentity: await authoring.resolveAuthoringPackIdentity(context),
    renderer: await authoring.resolveAuthoringRendererIdentity(context) };
  const current = await authoring.captureAuthoringWorkspace(active);
  const checked = authoring.compareSourceStructure({ ...active, snapshot: current, policy, recovery: "clear" });
  assert.equal(checked.status, "content-only");
  let recovery = "pending";
  const disposableAssets = await authoring.createFilesystemAssetStore({ assetsStoreRoot: paths.assets });
  if (process.argv[2]) {
    const bytes = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAHgAAAA/CAIAAACkW5tRAAAA9ElEQVR42u3QUQnAMBDA0EiqpWqYvQrZR8VMxQUGgQh4hHPf0dZ+RvuLny47frrs+Omy46fLjp8uO3667PjpsuOny46fLjt+uuz46bLjp8uOny47frrs+Omy46fLjp8uO3667PjpsuOny46fLjt+uuz46bLjp8uOny47frrs+Omy46fLjp8uO3667PjpsuOny46fLjt+uuz46bLjp8uOny47frrs+Omy46fLjp8uO3667PjpsuOny46fLjt+uuz46bLjp8uOny47frrs+Omy46fLjp8uO3667PjpsuOny46fLjt+uuz46bLjp8uOny47frrs+D+Ga/oPU04buQAAAABJRU5ErkJggg==", "base64"));
    await disposableAssets.upload({ fileName: "synthetic-social.png", declaredMimeType: "image/png", bytes });
    const media = join(paths.publicAssets, "..", "media");
    await mkdir(media, { recursive: true });
    await writeFile(join(media, "studio.png"), bytes, { flag: "wx" });
  }
  const disposable = process.argv[2] && await disposableAssets.upload({
    fileName: "unused.txt", declaredMimeType: "text/plain", bytes: new TextEncoder().encode("Synthetic unreferenced file"),
  });
  const reviewId = "cafefeed-0000-4000-8000-000000000001";
  const proposal = { title: "Synthetic copy", generation: 1, stale: false, state: "open", changes: [{ before: "Original", after: "Proposed" }], images: [] };
  const { server } = await startComposerDevServer({ workspaceRoot, host: "127.0.0.1", port: 0,
    authorizeTrash: async target => disposable && target.workspaceId === policy.workspaceId &&
      target.assetId === disposable.id && target.revision === disposable.revision ? "complete-unused" : "blocked",
    proposalReview: async (request, id) => id === reviewId && request.headers.cookie === "proof=editor" ? {
      inspect: async () => proposal,
      decide: async (target, generation, decision) => {
        assert.equal(target, reviewId);
        assert.equal(generation, 1);
        assert.equal(decision, "reject");
        proposal.state = "closed";
      },
    } : null,
    sourceContent: { policy, createLimits: { "zz-notes": 1, copy: 2 }, approvedFingerprint: checked.fingerprint, recovery: async () => recovery } });
  try {
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    assert.equal((await fetch(origin + "/review/" + reviewId)).status, 403);
    const { domainProviderConfig } = await server.ssrLoadModule("virtual:composer-domain-providers");
    assert.equal(JSON.stringify(domainProviderConfig).includes("never-forward"), false);
    const domain = domainProviderConfig.domains.content;
    const change = { ...edit, expected: String(current.tokens.content), operationKey: "installed-http-save", values: { [field]: "Edited over HTTP" } };
    const send = (operation, workspace = policy.workspaceId, payload = change) => fetch(origin + domain.endpoint, {
      method: "POST", headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json",
        [domain.capabilityHeader]: domain.capability, [domain.operationHeader]: operation, [domain.workspaceHeader]: workspace },
      body: JSON.stringify(payload), signal: globalThis.AbortSignal.timeout(15000),
    });
    assert.equal((await send("put-model")).status, 403);
    const draft = { ...content.entries[0], id: "note-test", modelId: "zz-notes", generation: 0, lifecycle: "draft", values: {} };
    const create = record => send("put-entry", policy.workspaceId, { record });
    assert.equal((await create(draft)).status, 409);
    assert.equal((await send("editorial-save", "another-workspace")).status, 409);
    assert.equal((await send("editorial-save")).status, 409);
    recovery = "clear";
    assert.equal((await create({ ...draft, modelId: "copy" })).status, 409);
    assert.equal((await create({ ...draft, id: edit.entry.recordId })).status, 409);
    assert.equal((await create({ ...draft, lifecycle: "published" })).status, 409);
    assert.equal((await create({ ...draft, values: { title: "Blocked" } })).status, 409);
    const saved = await send("editorial-save");
    assert.equal(saved.status, 200);
    const result = await saved.json();
    assert.equal(result.result.ok, true);
    assert.deepEqual(await (await send("editorial-save")).json(), result);
    if (process.argv[2]) {
      const { execFile } = await import("node:child_process");
      const { promisify } = await import("node:util");
      const query = new globalThis.URLSearchParams({ provider: edit.entry.providerId, model: edit.entry.modelId, entry: edit.entry.recordId });
      await promisify(execFile)(process.execPath, [process.argv[2], origin + "/content?" + query, reviewId, copyModel.fieldId("guide")]);
      assert.equal(proposal.state, "closed");
    }
    if (!process.argv[2]) assert.equal((await create(draft)).status, 200);
    assert.equal((await create({ ...draft, id: "over-limit" })).status, 409);
    const changed = (await (await send("editorial-read", policy.workspaceId, { entry: edit.entry, perspective: "working" })).json()).result.value;
    assert.equal(changed.values[field], process.argv[2] ? "Edited in Content" : "Edited over HTTP");
    if (process.argv[2]) {
      const { createHash } = await import("node:crypto");
      const guide = changed.values[copyModel.fieldId("guide")];
      assert.equal(guide.label, "Studio guide");
      assert.equal(guide.asset.versionId, createHash("sha256").update("First version").digest("hex"));
      assert.notEqual(guide.asset.assetId, record.id);
    }
    const restore = { entry: edit.entry, operationKey: "installed-restore", expected: changed.expected, revisionId: receipt.revisionId };
    recovery = "pending";
    assert.equal((await send("editorial-restore", policy.workspaceId, restore)).status, 409);
    recovery = "clear";
    const restored = await (await send("editorial-restore", policy.workspaceId, restore)).json();
    assert.equal(restored.result.ok, true);
    assert.deepEqual(await (await send("editorial-restore", policy.workspaceId, restore)).json(), restored);
  } finally { await server.close(); }
  if (disposable) {
    const restoredFile = (await disposableAssets.snapshot()).records.find(item => item.id === disposable.id);
    assert.equal(restoredFile.document.state, "active");
    assert.equal(restoredFile.revision, disposable.revision + 2);
    assert.deepEqual(restoredFile.document.versions, disposable.document.versions);
  }
  const after = await authoring.captureAuthoringWorkspace(active);
  assert.equal(after.project.providers.content[0].entries.filter(row => row.modelId === "zz-notes").length, 1);
  assert.equal(after.project.providers.content[0].entries.find(row => row.id === edit.entry.recordId).values[field], "Updated");
  if (process.argv[2]) {
    // A new disposable grant and real stdio subprocess. The editor principal is independent.
    const { randomUUID, createHash } = await import("node:crypto");
    const { promisify } = await import("node:util");
    const { execFile } = await import("node:child_process");
    const session = randomUUID();
    const binding = { workspaceId: after.workspaceId, grantId: randomUUID(), principal: "synthetic-agent", permissionRevision: "1" };
    const directory = join(workspaceRoot, "..", "synthetic-review");
    await mkdir(directory, { mode: 0o700 });
    const entry = edit.entry;
    const scoped = await authoring.projectSavedRead({ ...active, snapshot: after }, { ...binding, site: "Studio",
      pages: [{ path: "/", label: "Home" }], assets: [], models: [{ providerId: entry.providerId,
        modelId: entry.modelId, recordIds: [entry.recordId], fieldIds: [field], labelFieldId: field }] });
    const png = await readFile(join(paths.publicAssets, "..", "media", "studio.png"));
    const sha256 = createHash("sha256").update(png).digest("hex");
    const row = scoped.entries[0];
    assert.equal(row.fields.length, 1);
    assert.equal(row.fields[0].fieldId, field);
    row.fields[0].editable = true;
    await writeFile(join(workspaceRoot, "composer.mcp.mjs"),
      "export const authorize = () => ({..." + JSON.stringify(binding) + ", profile: 'draft', active: true, expiresAt: null, previewOrigin: process.env.TEST_REVIEW_ORIGIN});\n" +
      "export const read = () => (" + JSON.stringify(scoped) + ");\nexport const drafts = { current: authorize, " +
      "decode: async bytes => bytes.toString('base64') === '" + png.toString("base64") + "' ? {format:'png',width:120,height:63,pages:1} : null, directory: " + JSON.stringify(directory) + " };\n");
    const reviewServer = await startComposerDevServer({ workspaceRoot, host: "127.0.0.1", port: 0,
      sourceContent: { policy, approvedFingerprint: checked.fingerprint, recovery: async () => "clear" },
      nativeProposalReview: { binding, directory, current: () => true,
        editor: async (req, id) => req.headers.cookie === "synthetic=" + session && id === allowed ? "synthetic-human" : null,
        reviewPaths: () => mode === "hidden" ? [] : ["/"],
        permitsImage: (actor, id, asset) => mode === "image" && id === allowed && asset.versionId === sha256,
        permits: (actor, ref, fields) => mode !== "denied" && actor === "synthetic-human" && ref.providerId === entry.providerId &&
          ref.modelId === entry.modelId && ref.recordId === entry.recordId && fields.every(key => key === field) } });
    let allowed, mode;
    try {
      const origin = "http://127.0.0.1:" + reviewServer.server.httpServer.address().port;
      function call(name, args) {
        const commands = [
          { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "proof", version: "1" } } },
          { method: "notifications/initialized" }, { id: 2, method: "tools/call", params: { name, arguments: args } },
        ];
        const child = spawnSync(process.execPath, [join(workspaceRoot, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "mcp"], {
          cwd: workspaceRoot, encoding: "utf8", timeout: 15000, env: { ...process.env, TEST_REVIEW_ORIGIN: origin },
          input: commands.map(cmd => JSON.stringify({ jsonrpc: "2.0", ...cmd }) + "\n").join(""),
        });
        assert.equal(child.status, 0);
        const result = JSON.parse(child.stdout.trim().split("\n").at(-1)).result.structuredContent;
        assert.equal(result.ok, true, result.error?.code);
        return result.data;
      }
      function propose(key, value) {
        const { draftId } = call("composer_draft_open", { baseRevision: after.digest, title: "Disposable " + session, operationKey: "review-" + key + "-open" });
        const patched = call("composer_draft_patch", { draftId, expectedGeneration: 0, operationKey: "review-" + key + "-patch",
          changes: [{ kind: "entry.update", entry, expectedEntryGeneration: row.record.generation,
            fields: [{ fieldId: field, op: "set", value }] }] });
        assert.equal(patched.draft.generation, 1);
        assert.equal(patched.draft.reviewUrl, origin + "/review/" + draftId);
        return draftId;
      }
      async function inspect(id, action, state) {
        allowed = id;
        mode = action;
        await promisify(execFile)(process.execPath, [process.argv[3], origin, origin + "/review/" + id, session, action, sha256, String(png.length)]);
        assert.equal(call("composer_draft_get", { draftId: id }).draft.state, state);
      }
      const mediaId = propose("media", "Separate image");
      call("composer_draft_asset_upload", { draftId: mediaId, expectedGeneration: 1, operationKey: "upload-fixture",
        fileName: "review.png", mime: "image/png", sha256, dataBase64: png.toString("base64") });
      await inspect(mediaId, "no-image", "open");
      await inspect(mediaId, "image", "closed");
      const staleId = propose("stale", "Earlier proposal");
      const editId = propose("browser", "Synthetic copy edit");
      await inspect(editId, "denied", "open");
      await inspect(editId, "hidden", "open");
      await inspect(editId, "accept", "accepted");
      await inspect(staleId, "stale", "closed");
    } finally { await reviewServer.server.close(); }
    const acceptedSnapshot = await authoring.captureAuthoringWorkspace(active);
    assert.equal(acceptedSnapshot.project.providers.content[0].entries.find(item => item.id === entry.recordId).values[field], "Synthetic copy edit");
    await authoring.restoreSourceRevision({ ...active, policy, approvedFingerprint: checked.fingerprint, recovery: async () => "clear" },
      { entry, operationKey: "restore-synthetic", expected: String(acceptedSnapshot.tokens.content), revisionId: receipt.revisionId });
  }
  assert.deepEqual(await inventory(originalRoot), originalBytes);
} finally { await writeFile(configFile, originalConfig); }

// A is the reviewed, serialized capture. The stopped disposable editor has newer B.
const reviewed = JSON.parse(JSON.stringify(nativeSnapshot));
const approvedDigest = nativeSnapshot.digest;
const laterStore = await authoring.createFilesystemAssetStore({ assetsStoreRoot: paths.assets });
await laterStore.replace(record.id, { declaredMimeType: "text/plain", bytes: new TextEncoder().encode("Private replacement") }, { expectedRevision: 1 });
const later = await authoring.captureAuthoringWorkspace(sourceHost);
assert.equal(later.project.providers.content[0].entries.find(row => row.id === edit.entry.recordId).values[field], "Updated");
assert.notEqual(later.assets.lock.pins[0].versionId, reviewed.assets.lock.pins[0].versionId);
const renderInputs = { ...captureOptions, host: hostRenderer, approvedDigest, snapshot: reviewed };
await assert.rejects(siteBuild.renderReviewedHostSite({ ...renderInputs, snapshot: later }), /approved revision/);
await assert.rejects(siteBuild.renderReviewedHostSite({ ...renderInputs, renderer: upgradedRuntime.renderer }), /identity mismatch/);
await assert.rejects(siteBuild.renderReviewedHostSite({ ...renderInputs, host: { renderDocument: () => preview.html } }), /markers/);
const offline = await siteBuild.renderReviewedHostSite(renderInputs);
assert.equal(offline.revision, approvedDigest);
assert.deepEqual(offline.documents, approvedSite.documents);
assert.deepEqual(offline.assetFiles, approvedSite.assetFiles);
assert.deepEqual(offline.documents.map(item => item.pathname), ["/"]);
const html = offline.documents[0].html;
assert.ok(html.includes("<title>Original | Studio</title>") && html.includes("<h1>Original</h1>"));
assert.ok(html.includes(reviewed.assets.lock.pins[0].url));
assert.doesNotMatch(html, /Updated|Private replacement|data-composer|zudo-host-document|installed-native-proof/);
assert.deepEqual(await authoring.captureAuthoringWorkspace(sourceHost), later);
// Run the shipped bin from the unrelated host, projecting one saved field only.
const ref = edit.entry;
const grant = { profile: "read", active: true, expiresAt: null, workspaceId: later.workspaceId,
  principal: "local-editor", grantId: "installed-proof", permissionRevision: "v1" };
const permitted = { ...grant, site: "Installed proof", pages: [{ path: "/", label: "Home" }],
  models: [{ providerId: ref.providerId, modelId: ref.modelId, recordIds: [ref.recordId], fieldIds: [field], labelFieldId: field }],
  assets: [later.assets.lock.pins[0]] };
const projection = await authoring.projectSavedRead({ ...captureOptions, snapshot: later }, permitted);
assert.equal(projection.pages[0].locations[0].fieldIds[0], field);
assert.equal(projection.entries[0].record.label, "Updated");
assert.equal(projection.assets[0].asset.versionId, later.assets.lock.pins[0].versionId);
const restricted = await authoring.projectSavedRead({ ...captureOptions, snapshot: later },
  { ...permitted, models: [{ ...permitted.models[0], fieldIds: [] }], assets: [] });
assert.deepEqual(restricted.pages[0].locations, []);
assert.deepEqual(restricted.assets, []);
assert.ok(!JSON.stringify(restricted).includes("Updated"));
await assert.rejects(authoring.projectSavedRead({ ...captureOptions, snapshot: later },
  { ...permitted, workspaceId: "elsewhere" }), /workspace/);
await writeFile(join(workspaceRoot, "composer.mcp.mjs"),
  "export const authorize = () => (" + JSON.stringify(grant) + ");\nexport const read = () => (" + JSON.stringify(projection) + ");\n");
const messages = [
  { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "probe", version: "1" } } },
  { method: "notifications/initialized" },
  { id: 2, method: "tools/list" },
  { id: 3, method: "tools/call", params: { name: "composer_entry_get", arguments: { source: { revision: later.digest }, entry: ref } } },
  { id: 4, method: "tools/call", params: { name: "composer_draft_open", arguments: {} } },
];
const mcp = spawnSync(process.execPath, [join(workspaceRoot, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "mcp"], {
  cwd: workspaceRoot, encoding: "utf8", timeout: 15000, input: messages.map(message => JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n").join(""),
});
assert.equal(mcp.status, 0);
const replies = mcp.stdout.trim().split("\n").map(line => JSON.parse(line));
assert.deepEqual(replies.map(row => row.id), [1, 2, 3, 4]);
assert.equal(replies[1].result.tools.length, 9);
assert.deepEqual(replies[2].result.structuredContent.data.values, { [field]: "Updated" });
assert.equal(replies[3].result.structuredContent.error.code, "access_denied");
await mkdir(join(workspaceRoot, ".private-proposals"), { mode: 0o700 });
const draftGrant = { ...grant, profile: "draft", previewOrigin: "http://127.0.0.1:4321" };
await writeFile(join(workspaceRoot, "composer.mcp.mjs"),
  "export const authorize = () => (" + JSON.stringify(draftGrant) + ");\nexport const read = () => (" + JSON.stringify(projection) +
  ");\nexport const drafts = { current: authorize, directory: '.private-proposals' };\n");
const operationKey = "installed-open";
const draftMessages = [...messages.slice(0, 3),
  { id: 3, method: "tools/call", params: { name: "composer_draft_open", arguments: { baseRevision: later.digest, title: "Proof", operationKey } } },
  { id: 4, method: "tools/call", params: { name: "composer_receipt_get", arguments: { operationKey } } },
];
const proposals = spawnSync(process.execPath, [join(workspaceRoot, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "mcp"], {
  cwd: workspaceRoot, encoding: "utf8", timeout: 15000, input: draftMessages.map(message => JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n").join(""),
});
assert.equal(proposals.status, 0);
const results = proposals.stdout.trim().split("\n").map(line => JSON.parse(line).result);
assert.equal(results[1].tools.length, 13);
assert.equal(results[2].structuredContent.data.generation, 0);
assert.deepEqual(results[3].structuredContent.data.draft, results[2].structuredContent.data);
assert.deepEqual(await authoring.captureAuthoringWorkspace(sourceHost), later);
const reviewer = { ...sourceHost, actorId: "human", permits: (actor, entry, ids) =>
  actor === "human" && entry.recordId === ref.recordId && ids.every(id => id === field) };
const decision = { entry: ref, operationKey: "accepted-copy", expectedEntryGeneration: later.project.providers.content[0].entries.find(row => row.id === edit.entry.recordId).generation,
  baseRevision: later.digest, values: { [field]: "Human reviewed" }, clear: [] };
await assert.rejects(authoring.reviewSourceFields(reviewer, { ...decision, baseRevision: reviewed.digest }), /changed/);
assert.deepEqual(await authoring.captureAuthoringWorkspace(sourceHost), later);
const accepted = await authoring.reviewSourceFields(reviewer, decision);
assert.deepEqual(await authoring.readSourceReceipt(reviewer, { entry: ref, operationKey: decision.operationKey }), accepted);
assert.equal((await authoring.captureAuthoringWorkspace(sourceHost)).project.providers.content[0].entries.find(row => row.id === edit.entry.recordId).values[field], "Human reviewed");
const directory = join(workspaceRoot, "dist-site");
await mkdir(directory);
await writeFile(join(directory, "index.html"), html);
await mkdir(join(directory, "uploaded-assets"));
assert.equal(offline.assetFiles.length, 1);
const asset = offline.assetFiles[0];
assert.equal("/" + asset.fileName, reviewed.assets.lock.pins[0].url);
await writeFile(join(directory, asset.fileName), asset.source);
assert.equal(await readFile(join(directory, asset.fileName), "utf8"), "Installed authoring");
assert.equal(await readFile(join(directory, "index.html"), "utf8"), html);
await writeFile(join(directory, siteBuild.SITE_HEADERS), siteBuild.siteHeaders([{ path: asset.fileName, byteLength: asset.source.byteLength }]));
const manifest = await siteBuild.createSiteManifest({ directory, projectId: project.id, sourceRevision: "a".repeat(40), projectSourceRevision: offline.projectSourceRevision, routes: ["/"] });
const toolPackage = JSON.parse(await readFile(new URL(import.meta.resolve("zudo-composer/package.json")), "utf8"));
assert.deepEqual(manifest.tool, { name: toolPackage.name, version: toolPackage.version, ...(toolPackage.gitHead === undefined ? {} : { gitHead: toolPackage.gitHead }) });
await writeFile(join(directory, siteBuild.SITE_MANIFEST), JSON.stringify(manifest));
assert.deepEqual(await siteBuild.verifySiteStaticArtifact({ directory, expectedSourceRevision: "a".repeat(40) }), manifest);
await assert.rejects(siteBuild.verifySiteStaticArtifact({ directory, expectedSourceRevision: "b".repeat(40) }), /sourceRevision does not match/);
const withoutRevision = await siteBuild.createSiteManifest({ directory, projectId: project.id, projectSourceRevision: offline.projectSourceRevision, routes: ["/"] });
assert.equal(Object.hasOwn(withoutRevision, "sourceRevision"), false);
assert.deepEqual(withoutRevision.tool, manifest.tool);
await writeFile(join(directory, siteBuild.SITE_MANIFEST), JSON.stringify(withoutRevision));
assert.deepEqual(await siteBuild.verifySiteStaticArtifact({ directory }), withoutRevision);
await assert.rejects(siteBuild.verifySiteStaticArtifact({ directory, expectedSourceRevision: "a".repeat(40) }), /sourceRevision does not match/);
assert.ok((await readFile(join(assetsStoreRoot, "catalog.json"), "utf8")).includes(record.id));
assert.deepEqual(Object.keys(artifactsSync).sort(), ["ArtifactsSyncError", "composerReaderValidator", "createDirectoryAssetByteStore", "environmentCredentials", "nativeGitSource", "parseRemoteUrl", "setSyncRemote", "staticCredentials", "syncClone", "syncDirectoryFor", "syncPull", "syncPush", "syncStatus", "tokenEndpointCredentials"]);
const syncStatus = await artifactsSync.syncStatus({ composerConfig });
assert.equal(syncStatus.local, "no-base");
assert.match(syncStatus.localDigest, /^[0-9a-f]{64}$/);
const syncCli = spawnSync(process.execPath, [join(workspaceRoot, "node_modules/zudo-composer/bin/zudo-composer.mjs"), "sync", "status", "--root", workspaceRoot], { cwd: workspaceRoot, encoding: "utf8", timeout: 120_000 });
assert.equal(syncCli.status, 0, syncCli.stdout + syncCli.stderr);
assert.equal(JSON.parse(syncCli.stdout).result.localDigest, syncStatus.localDigest);
console.log("Packed public entries passed: authoring, filesystem persistence, host context, static compilation, installed tool identity, optional/exact host revision verification and the Artifacts sync entry and CLI.");
