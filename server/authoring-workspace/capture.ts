import { createHash } from "node:crypto";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { JsonValue, TrustedComponentPack } from "@zudo-composer/component-contract";
import type { ResolvedComposerConfig } from "../config/config";
import { executeAuthoringOperation } from "../edit/authoring-lease.mjs";
import { captureHost, openSelectedWorkspace } from "../edit/inspect";
import { fileValue, retainFileValues } from "../site-project-local/file-values";
import { captureWorkspaceSnapshot, checkWorkspaceCapture, type WorkspaceSnapshotSource, type WorkspaceToken } from "../../src/app/workspace-snapshot";
import { createWorkspaceSaveRegistry } from "../../src/app/workspace-sessions";
import { projectFromWorkspace } from "../../src/app/workspace-record";
import { createComponentCatalog } from "../../src/composer/model/types";
import { serializeSiteProject, writeCanonicalJson } from "../../src/site-project/model/canonical";
import { validateSiteProject } from "../../src/site-project/model/validation";
import type { SiteProject } from "../../src/site-project/model/types";
import { captureAuthoringProjectAssetLock } from "../../src/site-project/assets/capture";
import { compileSiteProject } from "../../src/site-project/compiler";
import { validateAssetReferenceLock, type AssetReferenceLock } from "../../src/assets/references";
import { validateAssetSnapshot, type AssetSnapshot } from "../../src/assets/model";
import type { StaticSiteCompilation } from "../site-build/compile";
import type { ResolvedComponentPack } from "../../plugins/component-pack.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface AuthoringRendererIdentity { id: string; version: string; module: string; digest: string }
export interface AuthoringPackIdentity { specifier: string; source: string; digest: string; compiler: string; contractDigest: string }
export interface AuthoringPublicFile { fileName: string; sourcePath: string }
export interface CapturedPublicFile { fileName: string; base64: string; checksum: string; byteLength: number }
export interface AuthoringWorkspaceSnapshot {
  schemaVersion: 1;
  digest: string;
  workspaceId: string;
  tokens: Readonly<Record<string, WorkspaceToken>>;
  project: SiteProject;
  componentPack: AuthoringPackIdentity & { manifestDigest: string };
  renderer: AuthoringRendererIdentity;
  publicFiles: CapturedPublicFile[];
  assets: {
    snapshot: AssetSnapshot;
    lock: AssetReferenceLock;
    files: { fileName: string; base64: string; checksum: string; byteLength: number }[];
  };
}
/** A capture without its identity, for work that ends inside the operation that made it. */
export type AuthoringWorkspaceState = Omit<AuthoringWorkspaceSnapshot, "digest">;
export interface CaptureAuthoringWorkspaceOptions {
  composerConfig: ResolvedComposerConfig;
  /** Explicit shipping manifest. Paths are normalized, workspace-relative files. */
  publicFiles?: readonly AuthoringPublicFile[];
  pack: TrustedComponentPack;
  packIdentity: AuthoringPackIdentity;
  renderer: AuthoringRendererIdentity;
}
export interface CompileAuthoringWorkspaceSnapshotOptions {
  snapshot: AuthoringWorkspaceSnapshot;
  pack: TrustedComponentPack;
  packIdentity: AuthoringPackIdentity;
  renderer: AuthoringRendererIdentity;
}
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** The hash of the canonical JSON text. A snapshot holds megabytes of file bytes, so that text is never built whole. */
function digest(value: unknown): string {
  const sha = createHash("sha256");
  let pending = "";
  writeCanonicalJson(value as JsonValue, (text) => {
    pending += text;
    if (pending.length < 65_536) return;
    sha.update(pending);
    pending = "";
  });
  return sha.update(pending).digest("hex");
}
const manifestIdentity = (options: Pick<CaptureAuthoringWorkspaceOptions, "pack" | "packIdentity">) => ({ ...options.packIdentity, manifestDigest: digest(options.pack.manifest) });
export async function identityRuntime(): Promise<typeof import("./identity-runtime.mjs")> {
  const root = dirname(fileURLToPath(import.meta.resolve("zudo-composer/package.json")));
  return import(/* @vite-ignore */ pathToFileURL(join(root, "server/authoring-workspace/identity-runtime.mjs")).href);
}
export async function resolveAuthoringPackIdentity(options: { composerConfig: ResolvedComposerConfig; pack: TrustedComponentPack; packIdentity: ResolvedComponentPack }): Promise<AuthoringPackIdentity> {
  return (await identityRuntime()).resolveAuthoringPackIdentity(options);
}
export async function resolveAuthoringRendererIdentity(options: { composerConfig: ResolvedComposerConfig }): Promise<AuthoringRendererIdentity> {
  return (await identityRuntime()).resolveAuthoringRendererIdentity(options);
}
function validateIdentities(options: Pick<CaptureAuthoringWorkspaceOptions, "renderer" | "packIdentity">) {
  if (!options.renderer.id?.trim() || !options.renderer.version?.trim()
    || !options.packIdentity.specifier?.trim() || !options.packIdentity.source?.trim()
    || !options.renderer.module?.trim() || !/^[a-f0-9]{64}$/.test(options.renderer.digest)
    || !options.packIdentity.compiler?.trim() || !/^[a-f0-9]{64}$/.test(options.packIdentity.contractDigest)
    || !/^[a-f0-9]{64}$/.test(options.packIdentity.digest)) throw new Error("Capture requires explicit renderer and immutable component-pack identities.");
}

interface SourceRead<T> { mutationToken: WorkspaceToken; value: T }

async function openCapture(options: Pick<CaptureAuthoringWorkspaceOptions, "composerConfig" | "pack">) {
  const host = await captureHost({ config: options.composerConfig, pack: options.pack });
  const { registry, compositions, content, mappings, sitemaps, assets } = host.stores;
  // captureHost has just read every store, so that is each source's first read.
  // The token checks around it refuse a store that moved since; a retry reads again.
  const source = <T>(id: string, token: () => Promise<WorkspaceToken>, opened: SourceRead<T>, readAgain: () => Promise<SourceRead<T>>): WorkspaceSnapshotSource<T> => {
    let first: SourceRead<T> | undefined = opened;
    return { id, token, read: async () => {
      const read = first ?? await readAgain();
      first = undefined;
      return read;
    } };
  };
  const recordSource = <T>(id: "compositions" | "mappings" | "sitemaps", store: { mutationToken(): Promise<WorkspaceToken>; snapshot(): Promise<{ mutationToken: WorkspaceToken; records: T }> }, records: T) =>
    source(id, () => store.mutationToken(), { mutationToken: host.tokens[id], value: records }, async () => { const snapshot = await store.snapshot(); return { mutationToken: snapshot.mutationToken, value: snapshot.records }; });
  const sources: WorkspaceSnapshotSource[] = [
    source("workspace", () => registry.generation(), { mutationToken: host.tokens.registry, value: host.workspace }, async () => {
      const before = await registry.generation();
      if (await registry.selection() !== host.workspaceId) throw new Error("Workspace selection changed during capture.");
      const value = await registry.open(host.workspaceId);
      if (!value || value.status !== "ready") throw new Error("Capture requires a ready workspace.");
      if (before !== await registry.generation()) throw new Error("Workspace metadata changed during capture.");
      return { mutationToken: before, value };
    }),
    recordSource("compositions", compositions, host.records.compositions),
    recordSource("mappings", mappings, host.records.mappings),
    recordSource("sitemaps", sitemaps, host.records.sitemaps),
    source("content", () => content.mutationToken(), { mutationToken: host.tokens.content, value: host.content }, async () => { const value = await content.readAll(); return { mutationToken: value.mutationToken, value }; }),
    source("assets", () => assets.mutationToken(), { mutationToken: host.tokens.assets, value: host.assets }, async () => { const value = await assets.snapshot(); return { mutationToken: value.mutationToken, value }; }),
  ];
  return { host, sources };
}

/**
 * Snapshots captured and frozen here. Nothing inside one can have changed since, so its digest, project and
 * file bytes need no second check, and its tokens can be compared with the stores it was read from.
 */
const captured = new WeakMap<AuthoringWorkspaceSnapshot, { composerConfig: ResolvedComposerConfig; sources: readonly WorkspaceSnapshotSource[]; overlay?: true }>();

/** Freezes every object, also those below an object that was already frozen on its own. */
function freezeAll(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  Object.freeze(value);
  for (const child of Object.values(value)) freezeAll(child);
}

function nativeProject(host: Awaited<ReturnType<typeof openCapture>>["host"], values: Readonly<Record<string, unknown>>): SiteProject {
  const project = projectFromWorkspace(values.workspace as typeof host.workspace);
  const native = { compositions: "files", content: "content-filesystem", mappings: "mapping-filesystem", sitemaps: "sitemap-filesystem" } as const;
  for (const domain of Object.keys(native) as (keyof typeof native)[]) {
    if (project.providers[domain].length !== 1 || project.providers[domain][0]!.id !== native[domain]) throw new Error("Capture requires exactly the four native filesystem providers.");
  }
  project.providers.compositions[0]!.records = values.compositions as SiteProject["providers"]["compositions"][number]["records"];
  project.providers.mappings[0]!.records = values.mappings as SiteProject["providers"]["mappings"][number]["records"];
  project.providers.sitemaps[0]!.records = values.sitemaps as SiteProject["providers"]["sitemaps"][number]["records"];
  const content = values.content as Awaited<ReturnType<typeof host.stores.content.readAll>>;
  project.providers.content[0]!.models = [...content.models];
  project.providers.content[0]!.entries = [...content.entries];
  return project;
}

/** Offline capture requires Save and a stopped editor. A live server must hold its
 * authoring lease. Operations claiming current editor/build state must flush browser
 * sessions first. Explicit saved-only read capabilities may omit browser flushing:
 * this capture includes persisted state only and still checks all durable tokens.
 * The snapshot is frozen; copy it to derive another one. */
export async function captureAuthoringWorkspace(options: CaptureAuthoringWorkspaceOptions): Promise<AuthoringWorkspaceSnapshot> {
  const { state, sources } = await captureState(options);
  const snapshot = { ...state, digest: authoringStateDigest(state) };
  freezeAll(snapshot);
  captured.set(snapshot, { composerConfig: options.composerConfig, sources });
  return snapshot;
}

/**
 * A snapshot captured in this process with another project in it, such as one
 * with unsaved drafts, for a preview. The project is frozen, and compiling
 * validates it. The digest names the capture and the project together. It is
 * not the digest of a capture, so no copy of this snapshot passes for one.
 */
export function overlayAuthoringWorkspaceSnapshot(snapshot: AuthoringWorkspaceSnapshot, project: SiteProject): AuthoringWorkspaceSnapshot {
  const own = captured.get(snapshot);
  if (!own) throw new Error("Only a snapshot captured in this process can take another project.");
  const overlay = { ...snapshot, project, digest: digest({ capture: snapshot.digest, project }) };
  freezeAll(project);
  captured.set(Object.freeze(overlay), { ...own, overlay: true });
  return overlay;
}

/** The `digest` a snapshot of this state carries. */
export function authoringStateDigest(state: AuthoringWorkspaceState): string { return digest(state); }

/** Everything a snapshot holds and every check it makes, without the cost of its digest. */
export async function captureAuthoringWorkspaceState(options: CaptureAuthoringWorkspaceOptions): Promise<AuthoringWorkspaceState> {
  return (await captureState(options)).state;
}

async function captureState(options: CaptureAuthoringWorkspaceOptions) {
  validateIdentities(options);
  return executeAuthoringOperation(options.composerConfig.workspaceRoot, async () => {
    const { host, sources } = await openCapture(options);
    const sessions = createWorkspaceSaveRegistry();
    const outcome = await captureWorkspaceSnapshot(host.workspaceId, sessions, sources);
    if (outcome.status !== "ready") throw new Error(`Workspace capture ${outcome.status}; save and retry.`);
    const { capture } = outcome;
    const project = nativeProject(host, capture.values);
    const validation = validateSiteProject(project, { componentPack: options.pack.manifest });
    if (!validation.ok) throw new Error(`Captured project is invalid: ${validation.diagnostics.map(({ message }) => message).join(" ")}`);
    const snapshot = capture.values.assets as AssetSnapshot;
    const locked = await captureAuthoringProjectAssetLock(project, host.manifest, host.stores.assets, snapshot);
    if (locked.status !== "ready" || !locked.lock) {
      const diagnostics = locked.status === "blocked" ? [...locked.causes, ...locked.diagnostics] : [];
      throw new Error(`Referenced Assets could not be captured exactly. ${diagnostics.map(({ message }) => message).join(" ")}`);
    }
    const files: AuthoringWorkspaceSnapshot["assets"]["files"] = [], paths = new Set<string>();
    for (const pin of locked.lock.pins) {
      if (files.some(({ fileName }) => fileName === pin.url.slice(1))) continue;
      if (!/^\/uploaded-assets\/sha256-[a-f0-9]{64}\.[a-z0-9]+$/.test(pin.url)) throw new Error("Unsafe captured asset path.");
      const bytes = await capturedBytes(join(options.composerConfig.paths.assets, "versions", basename(pin.url)), paths);
      if (bytes.byteLength !== pin.byteLength || bytes.checksum !== pin.checksum) throw new Error("Captured asset bytes differ from the reviewed version.");
      files.push({ fileName: pin.url.slice(1), ...bytes });
    }
    const publicFiles = await capturePublicFiles(options, paths);
    if (!samePublicFiles(publicFiles, await capturePublicFiles(options))) throw new Error("Public files changed during capture; retry.");
    retainFileValues(CAPTURED_BYTES, paths);
    if (!await checkWorkspaceCapture(capture, host.workspaceId, sessions, sources)) throw new Error("Workspace changed while capturing Assets; retry.");
    const state: AuthoringWorkspaceState = { schemaVersion: 1, workspaceId: host.workspaceId, tokens: capture.tokens, project, componentPack: manifestIdentity(options), renderer: { ...options.renderer }, publicFiles, assets: { snapshot, lock: locked.lock, files } };
    return { state, sources };
  });
}

/** Compare the durable tokens of the selected workspace; Content generation also rejects edit/revert. */
export async function isAuthoringWorkspaceSnapshotCurrent(options: CaptureAuthoringWorkspaceOptions, snapshot: AuthoringWorkspaceSnapshot): Promise<boolean> {
  validateIdentities(options);
  return executeAuthoringOperation(options.composerConfig.workspaceRoot, async () => {
    validateSnapshot(snapshot, options);
    if (!samePublicFiles(await capturePublicFiles(options), snapshot.publicFiles)) return false;
    const hasTokensOf = (workspaceId: string, sources: readonly WorkspaceSnapshotSource[]) =>
      checkWorkspaceCapture({ workspaceId: snapshot.workspaceId, sessionGeneration: 0, tokens: snapshot.tokens, values: {} }, workspaceId, createWorkspaceSaveRegistry(), sources);
    const own = captured.get(snapshot);
    if (own?.composerConfig === options.composerConfig) {
      const { workspaceId } = await openSelectedWorkspace(options.composerConfig);
      try { return await hasTokensOf(workspaceId, own.sources); }
      catch { /* An open store refuses its directory once that was replaced, as by a restored backup. Open the stores again. */ }
    }
    const { host, sources } = await openCapture(options);
    return hasTokensOf(host.workspaceId, sources);
  });
}

/** Migration preflight only: verifies the saved source independently of the newly
 * installed pack/renderer. This does NOT establish build compatibility or switch
 * authority. Keep the source fenced, and recheck after staging before activation. */
export async function isAuthoringWorkspaceSourceCurrent(
  options: Pick<CaptureAuthoringWorkspaceOptions, "composerConfig" | "pack" | "publicFiles">,
  snapshot: AuthoringWorkspaceSnapshot,
): Promise<boolean> {
  snapshot = structuredClone(snapshot);
  validateSnapshotIntegrity(snapshot);
  return executeAuthoringOperation(options.composerConfig.workspaceRoot, async () => {
    const { host, sources } = await openCapture(options);
    const sessions = createWorkspaceSaveRegistry();
    const outcome = await captureWorkspaceSnapshot(host.workspaceId, sessions, sources);
    if (outcome.status !== "ready") return false;
    const { capture } = outcome;
    if (snapshot.workspaceId !== host.workspaceId || digest(snapshot.tokens) !== digest(capture.tokens)
      || digest(snapshot.project) !== digest(nativeProject(host, capture.values))
      || digest(snapshot.assets.snapshot) !== digest(capture.values.assets)
      || !samePublicFiles(snapshot.publicFiles, await capturePublicFiles(options))) return false;
    const expectedAssets = new Map(snapshot.assets.lock.pins.map(pin => [pin.url.slice(1), pin]));
    if (snapshot.assets.files.length !== expectedAssets.size) throw new Error("Captured asset file set differs from the lock.");
    for (const file of snapshot.assets.files) {
      const pin = expectedAssets.get(file.fileName);
      if (!pin || file.checksum !== pin.checksum || file.byteLength !== pin.byteLength) throw new Error("Captured asset identity differs from the lock.");
      expectedAssets.delete(file.fileName);
      if (!/^uploaded-assets\/sha256-[a-f0-9]{64}\.[a-z0-9]+$/.test(file.fileName)) throw new Error("Unsafe captured asset path.");
      const bytes = await capturedBytes(join(options.composerConfig.paths.assets, "versions", basename(file.fileName)));
      if (bytes.byteLength !== file.byteLength || bytes.checksum !== file.checksum || bytes.base64 !== file.base64) return false;
    }
    if (!samePublicFiles(snapshot.publicFiles, await capturePublicFiles(options))) return false;
    return checkWorkspaceCapture(capture, host.workspaceId, sessions, sources);
  });
}

function validateSnapshotIntegrity(snapshot: AuthoringWorkspaceSnapshot) {
  if (captured.has(snapshot)) return;
  const { digest: expected, ...body } = snapshot;
  if (snapshot.schemaVersion !== 1 || expected !== digest(body)) throw new Error("Workspace snapshot digest mismatch.");
  if (!validateAssetSnapshot(snapshot.assets.snapshot) || !validateAssetReferenceLock(snapshot.assets.lock)
    || snapshot.assets.snapshot.mutationToken !== snapshot.assets.lock.mutationToken) throw new Error("Workspace snapshot Assets identity is invalid.");
}

export function validateSnapshot(snapshot: AuthoringWorkspaceSnapshot, options: Pick<CaptureAuthoringWorkspaceOptions, "pack" | "packIdentity" | "renderer">) {
  validateIdentities(options);
  validateSnapshotIntegrity(snapshot);
  if (digest(snapshot.componentPack) !== digest(manifestIdentity(options)) || digest(snapshot.renderer) !== digest(options.renderer)) throw new Error("Workspace snapshot component-pack or renderer identity mismatch.");
}

/** Compiles only the captured bytes; later drafts and root source files are irrelevant. */
export async function compileAuthoringWorkspaceSnapshot(options: CompileAuthoringWorkspaceSnapshotOptions): Promise<StaticSiteCompilation> {
  const own = captured.get(options.snapshot);
  const snapshot = own ? options.snapshot : structuredClone(options.snapshot);
  validateSnapshot(snapshot, options);
  if (!own || own.overlay) {
    const validation = validateSiteProject(snapshot.project, { componentPack: options.pack.manifest });
    if (!validation.ok) throw new Error(`Captured project is invalid: ${validation.diagnostics.map(({ message }) => message).join(" ")}`);
  }
  const intact = (file: Omit<CapturedPublicFile, "fileName">, source: Buffer) => own !== undefined
    || (source.toString("base64") === file.base64 && source.byteLength === file.byteLength && hash(source) === file.checksum);
  const expectedFiles = new Map(snapshot.assets.lock.pins.map(pin => [pin.url.slice(1), pin]));
  if (snapshot.assets.files.length !== expectedFiles.size) throw new Error("Captured asset file set differs from the lock.");
  const assetFiles: StaticSiteCompilation["assetFiles"] = [];
  for (const file of snapshot.assets.files) {
    const pin = expectedFiles.get(file.fileName);
    const source = Buffer.from(file.base64, "base64");
    if (!pin || !/^uploaded-assets\/sha256-[a-f0-9]{64}\.[a-z0-9]+$/.test(file.fileName)
      || !intact(file, source) || file.checksum !== pin.checksum || file.byteLength !== pin.byteLength) throw new Error("Captured asset bytes or path differ from the lock.");
    expectedFiles.delete(file.fileName);
    assetFiles.push({ fileName: file.fileName, source });
  }
  const names = new Set(assetFiles.map(file => file.fileName));
  for (const file of snapshot.publicFiles) {
    const source = Buffer.from(file.base64, "base64");
    if (!safeRelativePath(file.fileName) || names.has(file.fileName) || !intact(file, source)) throw new Error("Captured public file path, bytes or identity are invalid.");
    names.add(file.fileName); assetFiles.push({ fileName: file.fileName, source });
  }
  const compilation = await compileSiteProject(snapshot.project, { componentCatalog: createComponentCatalog(options.pack.manifest), policy: "release", assetLock: snapshot.assets.lock });
  if (compilation.status !== "ready") throw new Error(`Captured build is blocked: ${compilation.diagnostics.map(({ message }) => message).join(" ")}`);
  return { project: snapshot.project, build: compilation.build, projectSourceRevision: hash(serializeSiteProject(snapshot.project)), assetFiles, assetPins: snapshot.assets.lock.pins };
}

function safeRelativePath(value: string): boolean {
  return !!value && !isAbsolute(value) && !value.includes("\\") && !value.includes("\0") && value.split("/").every(part => !!part && part !== "." && part !== "..");
}
const CAPTURED_BYTES = "captured-bytes";
/** The bytes of one regular file, read again only after the file changed. A capture forgets the files it did not use. */
function capturedBytes(path: string, used?: Set<string>): Promise<{ base64: string; checksum: string; byteLength: number }> {
  used?.add(path);
  return fileValue(path, CAPTURED_BYTES, (bytes) => ({ base64: bytes.toString("base64"), checksum: hash(bytes), byteLength: bytes.byteLength }));
}

function samePublicFiles(left: readonly CapturedPublicFile[], right: readonly CapturedPublicFile[]): boolean {
  return left.length === right.length && left.every((file, index) => {
    const other = right[index]!;
    return file.fileName === other.fileName && file.checksum === other.checksum && file.byteLength === other.byteLength && file.base64 === other.base64;
  });
}

export async function capturePublicFiles(options: Pick<CaptureAuthoringWorkspaceOptions, "composerConfig" | "publicFiles">, used?: Set<string>): Promise<CapturedPublicFile[]> {
  const result = new Map<string, CapturedPublicFile>();
  const root = realpathSync.native(options.composerConfig.workspaceRoot);
  const manifest = options.publicFiles ?? publicDirectoryManifest(root, options.composerConfig.hostDocument?.publicDir);
  for (const file of manifest) {
    if (!safeRelativePath(file.fileName) || !safeRelativePath(file.sourcePath) || result.has(file.fileName)) throw new Error("Public files must have unique normalized artifact and workspace-relative paths.");
    const path = resolve(root, file.sourcePath);
    if (relative(root, realpathSync.native(path)) !== file.sourcePath || !lstatSync(path).isFile()) throw new Error("Public file escapes the host or is not a regular file.");
    result.set(file.fileName, { fileName: file.fileName, ...await capturedBytes(path, used) });
  }
  return [...result.values()].sort((a, b) => a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0);
}

function publicDirectoryManifest(root: string, directory: string | undefined): AuthoringPublicFile[] {
  if (directory === undefined) return [];
  if (!safeRelativePath(directory)) throw new Error("Public directory must be an explicit directory inside the host root.");
  const files: AuthoringPublicFile[] = [];
  const visit = (path: string, artifactPath: string) => {
    const absolute = resolve(root, path);
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink() || relative(root, realpathSync.native(absolute)) !== path) throw new Error("Public directory must not contain links or escape the host.");
    if (stat.isFile()) { files.push({ sourcePath: path, fileName: artifactPath }); return; }
    if (!stat.isDirectory()) throw new Error("Public directory contains a nonregular entry.");
    for (const name of readdirSync(absolute).sort()) visit(`${path}/${name}`, artifactPath ? `${artifactPath}/${name}` : name);
  };
  if (!lstatSync(resolve(root, directory)).isDirectory()) throw new Error("Public directory is not a directory.");
  visit(directory, "");
  return files;
}
