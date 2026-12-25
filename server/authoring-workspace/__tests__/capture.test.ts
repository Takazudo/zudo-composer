import { trashSourceAsset } from "../source-trash";
import { readSourceReceipt, reviewSourceFields, restoreSourceRevision, saveSourceContent } from "../source-content";
import { createNativeContentEditorial } from "../../../src/content/editorial/native";
import { compareCapturedStructure, compareSourceStructure } from "../source-policy";
import { createHash } from "node:crypto";
import { canonicalStringifyJson } from "../../../src/site-project/model/canonical";
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import { resolveComponentPack } from "../../../plugins/component-pack.mjs";
import { composer } from "../../config/config";
import { initializeAuthoringWorkspace } from "../../edit/initialize-workspace";
import { captureHost } from "../../edit/inspect";
import { acquireAuthoringLease } from "../../edit/authoring-lease.mjs";
import { defineSite, node, imageUse } from "../../../src/site-project/authoring";
import { workspaceDomainRoots } from "../../../src/shared/workspace-scope";
import { createFilesystemContentStore } from "../../../src/content/storage/filesystem/store";
import { createFilesystemAssetStore } from "../../../src/assets/storage/filesystem/store";
import { authoringStateDigest, captureAuthoringWorkspace, captureAuthoringWorkspaceState, compileAuthoringWorkspaceSnapshot, isAuthoringWorkspaceSnapshotCurrent, isAuthoringWorkspaceSourceCurrent, overlayAuthoringWorkspaceSnapshot, resolveAuthoringPackIdentity, resolveAuthoringRendererIdentity } from "../capture";

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "workspace-export-")); roots.push(workspaceRoot);
  const pack = defineComponentPack({ packId: "capture-proof", packVersion: "1.0.0", components: [defineComponent<{ text: string }>()((props: { text: string }) => props.text, {
    id: "paragraph", schemaVersion: 1, title: "Paragraph", description: "Proof", category: "Proof",
    source: { module: "capture-proof/components", exportKind: "named", exportName: "Paragraph" },
    defaults: { text: "" }, fields: [{ kind: "text", prop: "text", label: "Text" }],
  })] });
  const composerConfig = composer({ workspaceRoot, pack: "capture-proof/components", nativeEditing: { source: "workspace" } }, { env: {} });
  const assets = await createFilesystemAssetStore({ assetsStoreRoot: composerConfig.paths.assets });
  const asset = await assets.upload({ fileName: "pixel.png", declaredMimeType: "image/png", bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64") });
  const site = defineSite({ id: "proof", name: "Proof", componentPack: pack });
  const page = site.page({ id: "home", name: "Home", root: [node("paragraph", { text: "Reviewed" }, {}, "paragraph")] });
  const model = site.model({ id: "hero", name: "Hero", kind: "single", fields: [{ key: "image", kind: "asset-use", use: "image" }] });
  site.entry(model, { id: "hero-entry", values: { image: imageUse(asset.id, "Pixel") } });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page } });
  await initializeAuthoringWorkspace({ composerConfig, pack, project: site.toSiteProject(), workspaceId: "proof" });
  return { composerConfig, pack, packIdentity: { specifier: "capture-proof/components", source: "self", digest: "a".repeat(64), compiler: "compiler-proof", contractDigest: "c".repeat(64) }, renderer: { id: "capture-renderer", version: "1", module: "capture-proof/renderer", digest: "d".repeat(64) }, assets };
}

it("captures all native domains and exact referenced asset bytes, then builds without live storage", async () => {
  const options = await fixture();
  const snapshot = await captureAuthoringWorkspace(options);
  expect(Object.keys(snapshot.tokens).sort()).toEqual(["assets", "compositions", "content", "mappings", "sitemaps", "workspace"]);
  expect(snapshot.project.providers.content[0]!.entries).toHaveLength(1);
  expect(snapshot.assets.files).toHaveLength(1);
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(true);
  await rm(options.composerConfig.paths.data, { recursive: true });
  await writeFile(join(options.composerConfig.workspaceRoot, "site-project.json"), "invalid obsolete source");
  const build = await compileAuthoringWorkspaceSnapshot({ ...options, snapshot: JSON.parse(JSON.stringify(snapshot)) });
  expect(build.build.routes[0]!.composition.document.root[0]!.props.text).toBe("Reviewed");
  expect(build.assetFiles).toHaveLength(1);
});

it("rejects stale workspace generation after edit/revert but retains exact earlier build input", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const host = await captureHost({ config: options.composerConfig, pack: options.pack });
  // Inspection cannot generate derived JSX, so mutate through the content store.
  const entry = (await host.stores.content.readAll()).entries[0]!;
  const modified = structuredClone(entry); const fieldId = Object.keys(entry.values)[0]!; modified.values[fieldId] = { ...modified.values[fieldId] as object, alt: "Changed" };
  await host.stores.content.putEntry(modified);
  await host.stores.content.putEntry(entry);
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(false);
  expect((await compileAuthoringWorkspaceSnapshot({ ...options, snapshot })).build.routes).toHaveLength(1);
});

it("refuses unflushed live authoring and never creates missing workspace state", async () => {
  const options = await fixture();
  const lease = await acquireAuthoringLease(options.composerConfig.workspaceRoot, "live-editor");
  try { await expect(captureAuthoringWorkspace(options)).rejects.toMatchObject({ code: "authoring-busy" }); }
  finally { await lease.release(); }
  await rm(options.composerConfig.paths.data, { recursive: true });
  await expect(captureAuthoringWorkspace(options)).rejects.toThrow("existing canonical storage");
  await expect(readFile(join(options.composerConfig.paths.data, "workspaces/current.json"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("rejects changed snapshot data and mismatched renderer or installed pack", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const tampered = structuredClone(snapshot); tampered.assets.files[0]!.base64 = "AAAA";
  await expect(compileAuthoringWorkspaceSnapshot({ ...options, snapshot: tampered })).rejects.toThrow("digest mismatch");
  await expect(compileAuthoringWorkspaceSnapshot({ ...options, snapshot, renderer: { ...options.renderer, id: "other" } })).rejects.toThrow("identity mismatch");
  await expect(compileAuthoringWorkspaceSnapshot({ ...options, snapshot, packIdentity: { ...options.packIdentity, digest: "b".repeat(64) } })).rejects.toThrow("identity mismatch");
});

it("hands out a frozen snapshot, and checks a copy of it in full", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const isFrozen = (value: unknown): boolean => Object.isFrozen(value) && (typeof value !== "object" || value === null || Object.values(value).every(isFrozen));
  expect(isFrozen(snapshot)).toBe(true);
  expect(() => { snapshot.project.providers.content[0]!.entries[0]!.id = "changed"; }).toThrow(TypeError);
  const copy = structuredClone(snapshot);
  expect(await compileAuthoringWorkspaceSnapshot({ ...options, snapshot: copy })).toEqual(await compileAuthoringWorkspaceSnapshot({ ...options, snapshot }));
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, copy)).toBe(true);
  const { compositions } = workspaceDomainRoots(options.composerConfig.paths, snapshot.workspaceId);
  await writeFile(join(compositions, "composition-home.composition.json"), "{");
  await expect(isAuthoringWorkspaceSnapshotCurrent(options, copy)).rejects.toThrow("Invalid canonical Composition");
  await expect(isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).rejects.toThrow("Invalid canonical Composition");
});

it("checks a snapshot against the host it is asked about, not the one it came from", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const workspaceRoot = await mkdtemp(join(tmpdir(), "copied-host-")); roots.push(workspaceRoot);
  await cp(options.composerConfig.workspaceRoot, workspaceRoot, { recursive: true });
  const copied = { ...options, composerConfig: composer({ workspaceRoot, pack: "capture-proof/components", nativeEditing: { source: "workspace" } }, { env: {} }) };
  expect(await isAuthoringWorkspaceSnapshotCurrent(copied, snapshot)).toBe(true);
  const content = await createFilesystemContentStore({ contentRoot: workspaceDomainRoots(copied.composerConfig.paths, snapshot.workspaceId).content });
  await content.putEntry({ ...(await content.readAll()).entries[0]!, lifecycle: "draft" });
  expect(await isAuthoringWorkspaceSnapshotCurrent(copied, snapshot)).toBe(false);
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(true);
});

it("compares a snapshot with the stores that a restored backup put in place", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const { content: contentRoot } = workspaceDomainRoots(options.composerConfig.paths, snapshot.workspaceId);
  await rename(contentRoot, `${contentRoot}.moved`);
  await expect(isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).rejects.toThrow();
  await cp(`${contentRoot}.moved`, contentRoot, { recursive: true });
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(true);
  const content = await createFilesystemContentStore({ contentRoot });
  await content.putEntry({ ...(await content.readAll()).entries[0]!, lifecycle: "draft" });
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(false);
});

it("remembers the file bytes that the last capture used, and no older ones", async () => {
  const options = await fixture(); const root = options.composerConfig.workspaceRoot;
  await mkdir(join(root, "public"));
  for (const name of ["first.css", "second.css"]) await writeFile(join(root, "public", name), name);
  const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
  const remembered = () => [...(globalThis as unknown as Record<symbol, Map<string, unknown>>)[Symbol.for("zudo-composer.file-values.v1")]!.keys()]
    .filter((key) => key.startsWith("captured-bytes\0") && key.includes(root)).map((key) => basename(key)).sort();
  const capture = (name: string) => captureAuthoringWorkspace({ ...options, publicFiles: [{ fileName: name, sourcePath: `public/${name}` }] });
  const image = basename((await capture("first.css")).assets.files[0]!.fileName);
  expect(remembered()).toEqual(["first.css", image].sort());
  await capture("second.css");
  expect(remembered()).toEqual(["second.css", image].sort());
});

it("compiles a snapshot with unsaved drafts laid over it, and validates them", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const compile = (value: typeof snapshot) => compileAuthoringWorkspaceSnapshot({ ...options, snapshot: value });
  const withText = (text: string) => {
    const project = structuredClone(snapshot.project);
    project.providers.compositions[0]!.records[0]!.document.root[0]!.props.text = text;
    return project;
  };
  const draft = overlayAuthoringWorkspaceSnapshot(snapshot, withText("Draft"));
  const compiled = await compile(draft);
  expect(compiled.build.routes[0]!.composition.document.root[0]!.props.text).toBe("Draft");
  const { digest, ...body } = { ...structuredClone(snapshot), project: withText("Draft") };
  expect(digest).toBe(snapshot.digest);
  expect(compiled).toEqual(await compile({ ...body, digest: createHash("sha256").update(canonicalStringifyJson(body as never)).digest("hex") }));
  // The captured snapshot stays as it was, and both are compared with the saved workspace that they came from.
  expect((await compile(snapshot)).build.routes[0]!.composition.document.root[0]!.props.text).toBe("Reviewed");
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, draft)).toBe(true);

  expect(() => { draft.project.name = "Changed"; }).toThrow(TypeError);
  await expect(compile(overlayAuthoringWorkspaceSnapshot(snapshot, withText(1 as never)))).rejects.toThrow("Captured project is invalid");
  await expect(compile(structuredClone(draft))).rejects.toThrow("digest mismatch");
  expect(() => overlayAuthoringWorkspaceSnapshot(structuredClone(snapshot), withText("Draft"))).toThrow("captured in this process");
});

it("gives a capture without a digest the same identity and the same comparison as a snapshot", async () => {
  const options = await fixture();
  await mkdir(join(options.composerConfig.workspaceRoot, "public"));
  // Longer than one piece of the hashed text.
  await writeFile(join(options.composerConfig.workspaceRoot, "public/large.txt"), "日本語 text ".repeat(20_000));
  const inputs = { ...options, publicFiles: [{ fileName: "large.txt", sourcePath: "public/large.txt" }] };
  const snapshot = await captureAuthoringWorkspace(inputs), state = await captureAuthoringWorkspaceState(inputs);
  const { digest, ...body } = snapshot;
  expect(state).toEqual(body);
  expect(digest).toBe(createHash("sha256").update(canonicalStringifyJson(body as never)).digest("hex"));
  expect(authoringStateDigest(state)).toBe(digest);
  const same = { version: 1, workspaceId: snapshot.workspaceId, project: structuredClone(snapshot.project), templatePolicy: {} } as const;
  const edited = structuredClone(same); edited.project.providers.content[0]!.entries = [];
  const drifted = structuredClone(same); drifted.project.providers.compositions[0]!.records[0]!.document.name = "Different source";
  const statuses = [same, edited, drifted, { ...same, workspaceId: "other" }].map((policy) => {
    const comparison = compareCapturedStructure({ ...options, snapshot: state, policy, recovery: "clear" });
    expect(comparison).toEqual(compareSourceStructure({ ...options, snapshot, policy, recovery: "clear" }));
    return comparison.status;
  });
  expect(statuses).toEqual(["equivalent", "content-only", "drift", "blocked"]);
  expect(compareCapturedStructure({ ...options, snapshot: state, policy: same, recovery: "unknown" })).toEqual({ status: "blocked", reason: "recovery" });
});

it("captures only explicit shipping files and refuses traversal, then builds from captured bytes", async () => {
  const options = await fixture();
  await mkdir(join(options.composerConfig.workspaceRoot, "public"));
  await writeFile(join(options.composerConfig.workspaceRoot, "public/site.css"), "body{color:red}");
  const inputs = { ...options, publicFiles: [{ fileName: "assets/site.css", sourcePath: "public/site.css" }] };
  const snapshot = await captureAuthoringWorkspace(inputs);
  await writeFile(join(options.composerConfig.workspaceRoot, "public/site.css"), "body{color:blue}");
  const build = await compileAuthoringWorkspaceSnapshot({ ...options, snapshot });
  expect(Buffer.from(build.assetFiles.find(file => file.fileName === "assets/site.css")!.source).toString()).toBe("body{color:red}");
  expect(await isAuthoringWorkspaceSnapshotCurrent(inputs, snapshot)).toBe(false);
  await expect(captureAuthoringWorkspace({ ...options, publicFiles: [{ fileName: "../leak", sourcePath: "public/site.css" }] })).rejects.toThrow("normalized");
});

it("attests actual renderer source bytes and compiler/contract identity through the public helper runtime", async () => {
  const options = await fixture(); const root = options.composerConfig.workspaceRoot;
  await mkdir(join(root, "styles"), { recursive: true });
  await writeFile(options.composerConfig.paths.styles, "body { color: red; }");
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "capture-proof", type: "module", exports: { "./components": "./components.mjs", "./renderer": "./renderer.mjs", "./jsx-runtime": "./jsx-runtime.mjs", "./jsx-dev-runtime": "./jsx-runtime.mjs" } }));
  await writeFile(join(root, "components.mjs"), "export const Paragraph = props => props.text;\n");
  await writeFile(join(root, "renderer.mjs"), "export const renderDocument = () => '<body>First</body>';\n");
  await writeFile(options.composerConfig.configPath, "export default {};\n");
  await writeFile(join(root, "jsx-runtime.mjs"), "export const jsx = () => null;\n");
  const composerConfig = { ...options.composerConfig, hostDocument: { module: "capture-proof/renderer", jsxImportSource: "capture-proof", rendererId: "proof", rendererVersion: "1" } };
  const identity = await resolveAuthoringPackIdentity({ composerConfig, pack: options.pack, packIdentity: resolveComponentPack(root, "capture-proof/components") });
  expect(identity.compiler).toMatch(/^site-project-release\/2:[a-f0-9]{64}$/);
  expect(identity.contractDigest).toMatch(/^[a-f0-9]{64}$/);
  const before = await resolveAuthoringRendererIdentity({ composerConfig });
  await writeFile(join(root, "renderer.mjs"), "export const renderDocument = () => '<body>Changed</body>';\n");
  const after = await resolveAuthoringRendererIdentity({ composerConfig });
  expect(after.digest).not.toBe(before.digest);
  expect(after.id).toBe(before.id);
  expect(after.version).toBe(before.version);
  await writeFile(join(root, "jsx-runtime.mjs"), "export const jsx = () => 'changed runtime';\n");
  expect((await resolveAuthoringRendererIdentity({ composerConfig })).digest).not.toBe(after.digest);
});


it("checks migration source independently of new runtime identity without weakening exact build checks", async () => {
  const options = await fixture();
  const snapshot = await captureAuthoringWorkspace(options);
  const upgraded = { ...options, renderer: { ...options.renderer, version: "2" }, packIdentity: { ...options.packIdentity, digest: "b".repeat(64) } };
  expect(await isAuthoringWorkspaceSourceCurrent(upgraded, snapshot)).toBe(true);
  await expect(isAuthoringWorkspaceSnapshotCurrent(upgraded, snapshot)).rejects.toThrow("identity mismatch");
  await expect(compileAuthoringWorkspaceSnapshot({ ...upgraded, snapshot })).rejects.toThrow("identity mismatch");
  const host = await captureHost({ config: options.composerConfig, pack: options.pack });
  const entry = (await host.stores.content.readAll()).entries[0]!;
  const changed = structuredClone(entry); const field = Object.keys(entry.values)[0]!;
  changed.values[field] = { ...changed.values[field] as object, alt: "Later saved edit" };
  await host.stores.content.putEntry(changed);
  expect(await isAuthoringWorkspaceSourceCurrent(upgraded, snapshot)).toBe(false);
  await host.stores.content.putEntry(entry);
  expect(await isAuthoringWorkspaceSourceCurrent(upgraded, snapshot)).toBe(false);
});

it("migration preflight refuses tampered capture, busy source and changed public bytes without reseeding", async () => {
  const options = await fixture();
  await mkdir(join(options.composerConfig.workspaceRoot, "public"));
  await writeFile(join(options.composerConfig.workspaceRoot, "public/site.css"), "original");
  const inputs = { ...options, publicFiles: [{ fileName: "site.css", sourcePath: "public/site.css" }] };
  const snapshot = await captureAuthoringWorkspace(inputs);
  const invalid = structuredClone(snapshot); invalid.workspaceId = "foreign";
  await expect(isAuthoringWorkspaceSourceCurrent(inputs, invalid)).rejects.toThrow("digest mismatch");
  const lease = await acquireAuthoringLease(options.composerConfig.workspaceRoot, "source-editor");
  try { await expect(isAuthoringWorkspaceSourceCurrent(inputs, snapshot)).rejects.toMatchObject({ code: "authoring-busy" }); }
  finally { await lease.release(); }
  await writeFile(join(options.composerConfig.workspaceRoot, "public/site.css"), "changed");
  expect(await isAuthoringWorkspaceSourceCurrent(inputs, snapshot)).toBe(false);
  await rm(options.composerConfig.paths.data, { recursive: true });
  await expect(isAuthoringWorkspaceSourceCurrent(inputs, snapshot)).rejects.toThrow("existing canonical storage");
  await expect(readFile(join(options.composerConfig.paths.data, "workspaces/current.json"))).rejects.toMatchObject({ code: "ENOENT" });
});


it("migration source comparison detects different source data even at matching initial tokens", async () => {
  const first = await fixture();
  const snapshot = await captureAuthoringWorkspace(first);
  const workspaceRoot = await mkdtemp(join(tmpdir(), "copied-source-")); roots.push(workspaceRoot);
  await cp(first.composerConfig.workspaceRoot, workspaceRoot, { recursive: true });
  const composerConfig = composer({ workspaceRoot, pack: "capture-proof/components", nativeEditing: { source: "workspace" } }, { env: {} });
  const contentRoot = workspaceDomainRoots(composerConfig.paths, snapshot.workspaceId).content;
  // A distinct initialized source can have the same generation while holding
  // different Content. Recreate only this disposable copy through its store API.
  await rm(contentRoot, { recursive: true });
  const content = await createFilesystemContentStore({ contentRoot });
  const provider = structuredClone(snapshot.project.providers.content[0]!);
  const entry = provider.entries[0]!; const field = Object.keys(entry.values)[0]!;
  entry.values[field] = { ...entry.values[field] as object, alt: "Different original" };
  await content.seed({ models: provider.models, entries: provider.entries });
  const second = { ...first, composerConfig };
  expect((await captureAuthoringWorkspace(second)).tokens).toEqual(snapshot.tokens);
  expect(await isAuthoringWorkspaceSourceCurrent(second, snapshot)).toBe(false);
});

it("checks source with a genuinely incompatible new pack without rewriting the source", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const pack = defineComponentPack({ packId: "capture-proof", packVersion: "2.0.0", components: [defineComponent<{ text: string }>()((props: { text: string }) => props.text, {
    id: "replacement", schemaVersion: 1, title: "Replacement", description: "New pack", category: "Proof",
    source: { module: "capture-proof/components", exportKind: "named", exportName: "Replacement" },
    defaults: { text: "" }, fields: [{ kind: "text", prop: "text", label: "Text" }],
  })] });
  expect(await isAuthoringWorkspaceSourceCurrent({ ...options, pack }, snapshot)).toBe(true);
  await expect(captureAuthoringWorkspace({ ...options, pack })).rejects.toThrow("invalid");
  await expect(compileAuthoringWorkspaceSnapshot({ ...options, pack, snapshot })).rejects.toThrow("identity mismatch");
  expect((await captureAuthoringWorkspace(options)).digest).toBe(snapshot.digest);
});

it("migration source comparison detects changed immutable asset bytes even with unchanged catalog", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  const file = snapshot.assets.files[0]!;
  const bytes = Buffer.from(file.base64, "base64"); bytes[0] = bytes[0]! ^ 1;
  await writeFile(join(options.composerConfig.paths.assets, "versions", file.fileName.split("/").at(-1)!), bytes);
  expect(await isAuthoringWorkspaceSourceCurrent(options, snapshot)).toBe(false);
});


it("migration source refuses rehashed asset omissions and duplicate captured files", async () => {
  const options = await fixture(); const snapshot = await captureAuthoringWorkspace(options);
  for (const files of [[], [snapshot.assets.files[0]!, snapshot.assets.files[0]!]]) {
    const altered = structuredClone(snapshot); altered.assets.files = files;
    const { digest: originalDigest, ...body } = altered;
    expect(originalDigest).toBe(snapshot.digest);
    altered.digest = createHash("sha256").update(canonicalStringifyJson(body as never)).digest("hex");
    await expect(isAuthoringWorkspaceSourceCurrent(options, altered)).rejects.toThrow("file set differs");
  }
});

it("captures and reopens the normal blank-slug unassigned child with exact Assets, but builds only after route/source assignment", async () => {
  const options = await fixture();
  const before = await captureAuthoringWorkspace(options);
  const host = await captureHost({ config: options.composerConfig, pack: options.pack });
  const sitemap = structuredClone((await host.stores.sitemaps.snapshot()).records[0]!);
  const pending = { id: "new-page", title: "Untitled page", source: { kind: "unassigned" as const }, children: [] };
  sitemap.document.root[0]!.children.push(pending);
  await host.stores.sitemaps.put(sitemap);
  const snapshot = await captureAuthoringWorkspace(options);
  expect(snapshot.project.providers.sitemaps[0]!.records[0]!.document.root[0]!.children).toEqual([pending]);
  expect(snapshot.assets).toEqual(before.assets);
  expect(snapshot.publicFiles).toEqual(before.publicFiles);
  expect(snapshot.project.providers.content).toEqual(before.project.providers.content);
  expect(snapshot.project.providers.compositions).toEqual(before.project.providers.compositions);
  expect(snapshot.project.providers.mappings).toEqual(before.project.providers.mappings);
  expect(snapshot.tokens.sitemaps).not.toEqual(before.tokens.sitemaps);
  expect(snapshot.tokens).toEqual({ ...before.tokens, sitemaps: await host.stores.sitemaps.mutationToken() });
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(true);
  // Each capture reopens durable stores, as a stopped editor/restarted host does.
  expect(await captureAuthoringWorkspace(options)).toEqual(snapshot);
  await expect(compileAuthoringWorkspaceSnapshot({ ...options, snapshot })).rejects.toThrow("The Sitemap page has no assigned source.");
  const reopened = await captureHost({ config: options.composerConfig, pack: options.pack });
  const assigned = structuredClone((await reopened.stores.sitemaps.snapshot()).records[0]!);
  assigned.document.root[0]!.children[0]!.slug = "new-page";
  assigned.document.root[0]!.children[0]!.source = structuredClone(assigned.document.root[0]!.source);
  await reopened.stores.sitemaps.put(assigned);
  const complete = await captureAuthoringWorkspace(options);
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(false);
  const built = await compileAuthoringWorkspaceSnapshot({ ...options, snapshot: complete });
  expect(built.build.routes.map(route => route.pathname)).toEqual(["/", "/new-page"]);
  expect(complete.assets).toEqual(snapshot.assets);
  // The retained incomplete snapshot remains incomplete, never silently repaired.
  await expect(compileAuthoringWorkspaceSnapshot({ ...options, snapshot })).rejects.toThrow("The Sitemap page has no assigned source.");
});

it.each(["missing", "corrupt"])("still refuses %s immutable asset bytes for an unassigned saved page without changing canonical state", async kind => {
  const options = await fixture();
  const before = await captureAuthoringWorkspace(options);
  const host = await captureHost({ config: options.composerConfig, pack: options.pack });
  const sitemap = structuredClone((await host.stores.sitemaps.snapshot()).records[0]!);
  sitemap.document.root[0]!.children.push({ id: "pending", title: "Pending", slug: "pending", source: { kind: "unassigned" }, children: [] });
  await host.stores.sitemaps.put(sitemap);
  const saved = await host.stores.sitemaps.snapshot();
  const file = join(options.composerConfig.paths.assets, "versions", before.assets.files[0]!.fileName.split("/").at(-1)!);
  if (kind === "missing") await rm(file); else await writeFile(file, "corrupt immutable bytes");
  await expect(captureAuthoringWorkspace(options)).rejects.toThrow("Referenced Assets could not be captured exactly.");
  expect(await host.stores.sitemaps.snapshot()).toEqual(saved);
  expect((await host.stores.content.readAll()).mutationToken).toEqual(before.tokens.content);
});

it("distinguishes source drift and content edits without updating the captured workspace", async () => {
  const options = await fixture();
  const snapshot = await captureAuthoringWorkspace(options);
  const policy = { version: 1, workspaceId: snapshot.workspaceId, project: structuredClone(snapshot.project), templatePolicy: {} } as const;
  const input = { ...options, snapshot, policy, recovery: "clear" } as const;
  for (const missing of [null, {}, { project: null }]) {
    expect(compareSourceStructure({ ...input, policy: missing as never })).toEqual({ status: "blocked", reason: "invalid-source" });
    expect(compareSourceStructure({ ...input, snapshot: missing as never })).toEqual({ status: "blocked", reason: "invalid-capture" });
  }
  const initial = compareSourceStructure(input);
  expect(initial.status).toBe("equivalent");
  if (initial.status !== "equivalent") throw new Error("Missing baseline");
  expect(compareSourceStructure({ ...input, policy: { ...policy, templatePolicy: { suffix: " | Studio" } } }))
    .not.toMatchObject({ fingerprint: initial.fingerprint });
  expect(compareSourceStructure({ ...input, policy: { ...policy, templatePolicy: Number.NaN } }))
    .toMatchObject({ reason: "invalid-source" });
  const seeded = structuredClone(policy);
  seeded.project.providers.content[0]!.entries[0]!.generation++;
  expect(compareSourceStructure({ ...input, policy: seeded })).toEqual(initial);
  const different = structuredClone(policy);
  different.project.providers.sitemaps[0]!.records[0]!.document.root[0]!.title = "Other title";
  different.project.providers.content[0]!.models[0]!.document.fields[0]!.label = "Photo";
  expect(compareSourceStructure({ ...input, policy: different })).toMatchObject({
    status: "drift", changed: expect.arrayContaining([expect.stringMatching(/^fields\//), expect.stringMatching(/^pages\//)]),
  });
  policy.project.providers.content[0]!.entries = [];
  expect(compareSourceStructure(input)).toEqual({ ...initial, status: "content-only" });
  policy.project.providers.compositions[0]!.records[0]!.document.name = "Different source";
  expect(compareSourceStructure(input)).toMatchObject({ status: "drift", changed: [expect.stringMatching(/^compositions\//)] });
  for (const recovery of ["pending", "unknown"] as const) {
    expect(compareSourceStructure({ ...input, recovery })).toEqual({ status: "blocked", reason: "recovery" });
  }
  expect(compareSourceStructure({ ...input, policy: { ...policy, version: 2 } as never })).toMatchObject({ reason: "unsupported-version" });
  expect(compareSourceStructure({ ...input, snapshot: { ...snapshot, digest: "" } })).toMatchObject({ reason: "invalid-capture" });
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(true);
});

it("leaves absent workspace domains absent on rejected edits and disposal", async () => {
  const options = await fixture();
  const snapshot = await captureAuthoringWorkspace(options);
  const policy = { version: 1, workspaceId: "unselected", project: snapshot.project, templatePolicy: {} } as const;
  const host = { ...options, policy, approvedFingerprint: "0".repeat(64), recovery: async () => "clear" as const,
    authorizeTrash: async () => "complete-unused" as const };
  const entry = { providerId: "content-filesystem", modelId: "hero", recordId: "hero-entry" };
  const roots = workspaceDomainRoots(options.composerConfig.paths, policy.workspaceId);
  const unchanged = async () => {
    for (const root of Object.values(roots)) await expect(lstat(root)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await captureAuthoringWorkspace(options)).toEqual(snapshot);
  };
  await expect(saveSourceContent(host, { entry, expected: String(snapshot.tokens.content), operationKey: "wrong-workspace",
    values: {}, clear: [] })).rejects.toThrow();
  await unchanged();
  const asset = snapshot.assets.snapshot.records[0]!;
  await expect(trashSourceAsset(host, asset.id, asset.revision)).rejects.toThrow();
  await unchanged();
});

it("checks newly selected images before persistence and preserves pinned uses and receipts after replacement", async () => {
  const options = await fixture();
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");
  const twin = await options.assets.upload({ fileName: "twin.png", declaredMimeType: "image/png", bytes });
  const text = await options.assets.upload({ fileName: "file.txt", declaredMimeType: "text/plain", bytes: Buffer.from("text") });
  const snapshot = await captureAuthoringWorkspace(options);
  const policy = { version: 1, workspaceId: snapshot.workspaceId, project: snapshot.project, templatePolicy: {} } as const;
  const comparison = compareSourceStructure({ ...options, snapshot, policy, recovery: "clear" });
  if (comparison.status !== "equivalent") throw new Error("Expected equivalent projection");
  const host = { ...options, policy, approvedFingerprint: comparison.fingerprint, recovery: async () => "clear" as const };
  const entry = { providerId: "content-filesystem", modelId: "hero", recordId: "hero-entry" };
  const field = Object.keys(snapshot.project.providers.content[0]!.entries[0]!.values)[0]!;
  const exact = { providerId: "asset-files", assetId: twin.id, versionId: twin.document.currentVersionId };
  const values = (asset: { providerId: string; assetId: string; versionId?: string }, alt = "Pixel") => ({ [field]: { ...imageUse(twin.id, alt), asset } });
  const request = { entry, operationKey: "select-twin", expected: String(snapshot.tokens.content), clear: [], values: values(exact) };
  for (const asset of [{ ...exact, assetId: "source" }, { ...exact, providerId: "other" },
    { ...exact, versionId: "f".repeat(64) }, { providerId: exact.providerId, assetId: twin.id },
    { ...exact, assetId: text.id, versionId: text.document.currentVersionId }]) {
    await expect(saveSourceContent(host, { ...request, values: values(asset) })).rejects.toThrow();
  }
  expect((await captureAuthoringWorkspace(options)).digest).toBe(snapshot.digest);
  const receipt = await saveSourceContent(host, request);
  await options.assets.replace(twin.id, { declaredMimeType: "image/png", bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") }, { expectedRevision: twin.revision });
  expect(await saveSourceContent(host, request)).toEqual(receipt);
  await saveSourceContent(host, { ...request, expected: receipt.expected, operationKey: "keep-pin", values: values(exact, "New alt") });
  const saved = (await captureAuthoringWorkspace(options)).project.providers.content[0]!.entries[0]!;
  expect(saved.values).toEqual(values(exact, "New alt"));
});

it("fences recovery and drift, then saves an independent field through the native receipt owner", async () => {
  const options = await fixture();
  const snapshot = await captureAuthoringWorkspace(options);
  const policy = { version: 1, workspaceId: snapshot.workspaceId, project: structuredClone(snapshot.project), templatePolicy: {} } as const;
  const comparison = compareSourceStructure({ ...options, snapshot, policy, recovery: "clear" });
  if (comparison.status !== "equivalent") throw new Error("Expected equivalent projection");
  const host = { ...options, policy, approvedFingerprint: comparison.fingerprint, recovery: async () => "clear" as const };
  const open = async () => {
    const { stores } = await captureHost({ config: options.composerConfig, pack: options.pack });
    return createNativeContentEditorial({ store: stores.content, provenance: { actor: { id: "local-owner" }, source: "content-editor" }, readPublished: async () => null });
  };
  const entry = { providerId: "content-filesystem", modelId: "hero", recordId: "hero-entry" };
  const read = async () => (await open()).readEntry({ entry, perspective: "working" });
  const before = await read();
  const fieldId = Object.keys(before.values)[0]!;
  const request = { entry, expected: before.expected, operationKey: "edit-alt", values: { [fieldId]: { ...before.values[fieldId] as object, alt: "New description" } }, clear: [] };
  await expect(saveSourceContent({ ...host, recovery: async () => "pending" }, request)).rejects.toThrow(/recovery/);
  await expect(saveSourceContent({ ...host, approvedFingerprint: "0".repeat(64) }, request)).rejects.toThrow(/structure/);
  const drift = structuredClone(policy);
  drift.project.providers.sitemaps[0]!.records[0]!.document.root[0]!.title = "Changed title";
  await expect(saveSourceContent({ ...host, policy: drift }, request)).rejects.toThrow(/structure/);
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, snapshot)).toBe(true);
  const receipt = await saveSourceContent(host, request);
  expect(await saveSourceContent(host, request)).toEqual(receipt);
  await expect(saveSourceContent(host, { ...request, operationKey: "stale-change" })).rejects.toMatchObject({ code: "revision-conflict" });
  await expect(saveSourceContent(host, { ...request, values: {} })).rejects.toMatchObject({ code: "operation-key-reuse" });
  expect((await read()).values[fieldId]).toMatchObject({ alt: "New description" });
  const second = await saveSourceContent(host, { ...request, expected: receipt.expected, operationKey: "edit-again", values: before.values });
  const restore = { entry, expected: second.expected, operationKey: "restore-alt", revisionId: receipt.revisionId! };
  await expect(restoreSourceRevision({ ...host, recovery: async () => "unknown" }, restore)).rejects.toThrow(/recovery/);
  await expect(restoreSourceRevision(host, { ...restore, expected: receipt.expected })).rejects.toMatchObject({ code: "revision-conflict" });
  const restored = await restoreSourceRevision(host, restore);
  expect(restored.revisionId).not.toEqual(receipt.revisionId);
  expect(await restoreSourceRevision(host, restore)).toEqual(restored);
  expect((await read()).values[fieldId]).toMatchObject({ alt: "New description" });
  const reopened = await captureAuthoringWorkspace(options);
  expect(compareSourceStructure({ ...options, policy, snapshot: reopened, recovery: "clear" })).toMatchObject({ status: "content-only", fingerprint: comparison.fingerprint });
  const reviewer = { ...host, actorId: "editor", permits: () => true };
  const generation = reopened.project.providers.content[0]!.entries.find(row => row.id === entry.recordId)!.generation;
  const proposed = { entry, baseRevision: reopened.digest, expectedEntryGeneration: generation,
    values: before.values, clear: [], operationKey: "human-approved" };
  await expect(reviewSourceFields({ ...reviewer, permits: () => false }, proposed)).rejects.toThrow(/denied/);
  await expect(reviewSourceFields(reviewer, { ...proposed, expectedEntryGeneration: generation + 1 })).rejects.toThrow(/changed/);
  await expect(reviewSourceFields(reviewer, { ...proposed, baseRevision: snapshot.digest })).rejects.toThrow(/changed/);
  expect(await isAuthoringWorkspaceSnapshotCurrent(options, reopened)).toBe(true);
  const accepted = await reviewSourceFields(reviewer, proposed);
  expect(await readSourceReceipt(reviewer, proposed)).toEqual(accepted);
  expect(await readSourceReceipt({ ...reviewer, actorId: "other" }, proposed)).toBeNull();
  expect((await read()).values).toEqual(before.values);
  await expect(reviewSourceFields(reviewer, proposed)).rejects.toThrow(/changed/);
});

it("requires complete host clearance, no project use and a current catalog for reversible trash", async () => {
  const options = await fixture();
  const store = options.assets;
  const used = (await store.snapshot()).records[0]!;
  const upload = (fileName: string) => store.upload({ fileName, declaredMimeType: "text/plain", bytes: Buffer.from(fileName) });
  const unused = await upload("unused.txt");
  const snapshot = await captureAuthoringWorkspace(options);
  const policy = { version: 1, workspaceId: snapshot.workspaceId, project: snapshot.project, templatePolicy: {} } as const;
  const comparison = compareSourceStructure({ ...options, snapshot, policy, recovery: "clear" });
  if (comparison.status !== "equivalent") throw new Error("Expected equivalent projection");
  const host = { ...options, policy, approvedFingerprint: comparison.fingerprint, recovery: async () => "clear" as const,
    authorizeTrash: async () => "complete-unused" as const };
  await expect(trashSourceAsset(host, used.id, used.revision)).rejects.toMatchObject({ code: "blocked" });
  await expect(trashSourceAsset({ ...host, authorizeTrash: async () => "blocked" }, unused.id, unused.revision)).rejects.toMatchObject({ code: "blocked" });
  await expect(trashSourceAsset({ ...host, recovery: async () => "pending" }, unused.id, unused.revision)).rejects.toMatchObject({ code: "blocked" });
  await expect(trashSourceAsset(host, unused.id, unused.revision + 1)).rejects.toMatchObject({ code: "blocked" });
  expect(await store.snapshot()).toEqual(snapshot.assets.snapshot);
  await expect(trashSourceAsset({ ...host, authorizeTrash: async () => {
    await upload("concurrent.txt");
    return "complete-unused";
  } }, unused.id, unused.revision)).rejects.toMatchObject({ code: "conflict" });
  const trashed = await trashSourceAsset(host, unused.id, unused.revision);
  expect(trashed.document.state).toBe("trash");
  const restored = await store.restore(unused.id, { expectedRevision: trashed.revision });
  expect(restored.document.versions).toEqual(unused.document.versions);
  expect(restored.document.state).toBe("active");
});
