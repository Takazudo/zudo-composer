import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import {
  createSmartHttpTransport, runDeliverySlice,
  type AssetEntry, type DeliveryIntent, type DeliveryJobState, type DeliverySliceReport, type GitObjectId, type GitTransport,
  type RepositoryIdentity, type SnapshotManifestV1, type TransportCredential,
} from "@takazudo/zudo-artifacts-store";
import type { ResolvedComposerConfig } from "../config/config";
import { executeAuthoringOperation } from "../edit/authoring-lease.mjs";
import {
  captureData, captureTree, createDirectoryAssetByteStore, decodeTree, readVerifiedAssets, writeDecodedData,
  type AssetByteStore, type AssetProblem, type CapturedData,
} from "./codec";
import { ArtifactsSyncError, dataDomainLayout, LOCAL_DIRECTORIES } from "./inventory";
import { nativeGitSource, readRemoteCheckpoint, type RemoteSourceFactory } from "./remote";
import { FileSyncStore, outstanding, type SyncRemote, type SyncStateV1 } from "./store";

/** One data root syncs with exactly one repository. */
export const REPOSITORY_KEY = "data";
export const SYNC_AUTHOR = { name: "Zudo Composer", email: "sync@zudo-composer.invalid" } as const;

/** Issues short-lived repository tokens. Tokens are never persisted, logged or committed. */
export interface CredentialSource {
  issue(repository: RepositoryIdentity, scope: "read" | "write"): Promise<TransportCredential>;
}

export interface ArtifactsSyncOptions {
  composerConfig: ResolvedComposerConfig;
  /** Sync state, snapshots, staging and backups. Default: `<dataDir>.zudo-sync` beside the data root. */
  syncDirectory?: string;
  credentials?: CredentialSource;
  /** Push transport. Default: Git smart HTTP over the global `fetch`. */
  transport?: GitTransport;
  /** Pull/clone reader. Default: native `git fetch` into a disposable bare repository. */
  remoteSource?: RemoteSourceFactory;
  /** Where immutable asset bytes live outside Git. Default: `<syncDirectory>/asset-bytes`. */
  assetStore?: AssetByteStore;
  /** Validates a staged data root with Composer's own readers before it replaces anything. */
  validate?: (staged: ResolvedComposerConfig) => Promise<void>;
  now?: () => number;
  /** Test seam: called before each swap step. */
  onSwapStep?: (step: "renamed-old" | "renamed-new") => Promise<void> | void;
}

export interface SyncJobSummary { operationId: string; sequence: number; state: DeliveryJobState; digest: string; commit?: GitObjectId; errorClass?: string }

export interface SyncStatus {
  dataRoot: string;
  syncDirectory: string;
  remote: SyncRemote | null;
  base: SyncStateV1["base"];
  /** Null when an editor holds the authoring lease. */
  localDigest: string | null;
  local: "clean" | "changed" | "no-base" | "busy";
  remoteHead?: GitObjectId | null;
  remoteState?: "same" | "ahead" | "empty";
  jobs: SyncJobSummary[];
  missingAssets: AssetProblem[];
  backups: SyncStateV1["backups"];
}

export interface PushResult {
  action: "delivered" | "unchanged" | "pending" | "conflict" | "failed";
  digest: string;
  commit?: GitObjectId;
  jobs: SyncJobSummary[];
  reports: DeliverySliceReport[];
  /** Why delivery could not proceed, when known (never contains a token). */
  problem?: string;
}
export interface PullResult { action: "pulled" | "up-to-date" | "cloned"; commit: GitObjectId; digest: string; backup?: string }

const LOCK_FILE = ".sync.lock";
const SWAP_FILE = "swap.json";
const stamp = (now: number) => new Date(now).toISOString().replace(/[:.]/g, "-");

export function syncDirectoryFor(config: ResolvedComposerConfig): string {
  return join(dirname(config.paths.data), `${basename(config.paths.data)}.zudo-sync`);
}

/** Parses an Artifacts-style Git URL: `<origin>/git/<namespace>/<name>.git`. */
export function parseRemoteUrl(url: string, names: { namespace?: string; name?: string } = {}): SyncRemote {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new ArtifactsSyncError("invalid-request", `Not a URL: ${url}.`); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new ArtifactsSyncError("invalid-request", "The remote URL must not carry credentials, a query or a fragment.");
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname))) {
    throw new ArtifactsSyncError("invalid-request", "The remote must be https, or http on loopback only.");
  }
  const match = /\/git\/([^/]+)\/([^/]+)\.git$/.exec(parsed.pathname);
  const namespace = names.namespace ?? match?.[1];
  const name = names.name ?? match?.[2];
  if (!namespace || !name) throw new ArtifactsSyncError("invalid-request", "Give --namespace and --name for a remote URL that is not <origin>/git/<namespace>/<name>.git.");
  return { url: parsed.href, namespace, name };
}

export function repositoryIdentity(remote: SyncRemote): RepositoryIdentity {
  return { namespace: remote.namespace, name: remote.name, generation: 0, remote: remote.url, branch: "main" };
}

function stagedConfig(config: ResolvedComposerConfig, staging: string): ResolvedComposerConfig {
  const move = (path: string) => join(staging, relative(config.paths.data, path));
  return { ...config, paths: { ...config.paths, data: staging, compositions: move(config.paths.compositions), content: move(config.paths.content), mappings: move(config.paths.mappings), sitemaps: move(config.paths.sitemaps), assets: move(config.paths.assets) } };
}

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function withSyncLock<T>(directory: string, action: () => Promise<T>): Promise<T> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, LOCK_FILE);
  let handle;
  try { handle = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600); } catch (cause) {
    throw new ArtifactsSyncError("sync-busy", `Another sync command is running for this data root. After a crash, check no sync process remains before removing ${path}.`, cause);
  }
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
    await handle.close();
    return await action();
  } finally { await unlink(path).catch(() => {}); }
}

function underLease<T>(config: ResolvedComposerConfig, action: () => Promise<T>): Promise<T> {
  return executeAuthoringOperation(config.workspaceRoot, action).catch((error: unknown) => {
    if ((error as { code?: string }).code === "authoring-busy") throw new ArtifactsSyncError("authoring-busy", (error as Error).message, error);
    throw error;
  });
}

interface SwapJournal { dataRoot: string; staging: string; backup: string }

/** Moves this machine's local-only stores from the previous root into the new one. */
async function carryLocalDirectories(journal: SwapJournal): Promise<void> {
  for (const name of LOCAL_DIRECTORIES) {
    if (await exists(join(journal.backup, name)) && !(await exists(join(journal.dataRoot, name)))) await rename(join(journal.backup, name), join(journal.dataRoot, name));
  }
}

/** Finishes or undoes an interrupted swap so the data root is either the old or the new tree. */
export async function recoverSwap(syncDirectory: string): Promise<"none" | "completed" | "rolled-forward" | "rolled-back"> {
  const path = join(syncDirectory, SWAP_FILE);
  let journal: SwapJournal;
  try { journal = JSON.parse(await readFile(path, "utf8")); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "none";
    throw error;
  }
  const [data, staging, backup] = await Promise.all([exists(journal.dataRoot), exists(journal.staging), exists(journal.backup)]);
  let outcome: "completed" | "rolled-forward" | "rolled-back";
  if (data && !staging) { if (backup) await carryLocalDirectories(journal); outcome = "completed"; }
  else if (!data && staging && backup) { await rename(journal.staging, journal.dataRoot); await carryLocalDirectories(journal); outcome = "rolled-forward"; }
  else if (data && staging && !backup) { await rm(journal.staging, { recursive: true, force: true }); outcome = "rolled-back"; }
  else throw new ArtifactsSyncError("swap-recovery", `An interrupted swap needs manual recovery; see ${path}.`, journal);
  await unlink(path);
  return outcome;
}

async function swapIn(options: ArtifactsSyncOptions, syncDirectory: string, journal: SwapJournal): Promise<void> {
  await mkdir(dirname(journal.backup), { recursive: true });
  await writeFile(join(syncDirectory, SWAP_FILE), `${JSON.stringify(journal)}\n`, { flag: "wx" });
  await rename(journal.dataRoot, journal.backup);
  await options.onSwapStep?.("renamed-old");
  await rename(journal.staging, journal.dataRoot);
  await options.onSwapStep?.("renamed-new");
  await carryLocalDirectories(journal);
  await unlink(join(syncDirectory, SWAP_FILE));
}

function context(options: ArtifactsSyncOptions) {
  const config = options.composerConfig;
  const layout = dataDomainLayout(config.paths);
  const directory = options.syncDirectory ?? syncDirectoryFor(config);
  const store = new FileSyncStore(directory);
  const assetStore = options.assetStore ?? createDirectoryAssetByteStore(join(directory, "asset-bytes"));
  const now = options.now ?? Date.now;
  return { config, layout, directory, store, assetStore, now, transport: options.transport ?? createSmartHttpTransport() };
}
type Context = ReturnType<typeof context>;

function requireCredentials(options: ArtifactsSyncOptions): CredentialSource {
  if (!options.credentials) throw new ArtifactsSyncError("credential", "No credential source is configured. Set ZUDO_COMPOSER_SYNC_TOKEN_URL (a token endpoint) or ZUDO_COMPOSER_SYNC_TOKEN.");
  return options.credentials;
}

function summarize(state: SyncStateV1): SyncJobSummary[] {
  return state.jobs.filter(job => !job.abandoned).sort((a, b) => a.intent.sequence - b.intent.sequence).map(job => ({
    operationId: job.intent.operationId, sequence: job.intent.sequence, state: job.state, digest: job.intent.snapshotDigest,
    ...(job.receipt ? { commit: job.receipt.commit } : {}), ...(job.errorClass ? { errorClass: job.errorClass } : {}),
  }));
}

async function persistSnapshot(ctx: Context, captured: CapturedData): Promise<void> {
  for (const asset of captured.manifest.assets.assets) {
    const source = captured.assetSources.get(asset.id)!;
    await ctx.assetStore.write(asset, new Uint8Array(await readFile(source)));
  }
  for (const file of captured.manifest.files) {
    const path = join(ctx.directory, "objects", file.sha256.slice(0, 2), file.sha256);
    if (await exists(path)) continue;
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporary, captured.files.get(file.path)!, { flag: "wx" });
    await rename(temporary, path);
  }
  const path = join(ctx.directory, "snapshots", `${captured.digest}.json`);
  if (!(await exists(path))) {
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(captured.manifest)}\n`, { flag: "wx" });
    await rename(temporary, path);
  }
}

function snapshotLoader(ctx: Context) {
  return {
    async load(intent: DeliveryIntent) {
      const manifest = JSON.parse(await readFile(join(ctx.directory, "snapshots", `${intent.snapshotRef}.json`), "utf8")) as SnapshotManifestV1;
      return { manifest, files: { read: async (file: SnapshotManifestV1["files"][number]) => new Uint8Array(await readFile(join(ctx.directory, "objects", file.sha256.slice(0, 2), file.sha256))) } };
    },
  };
}

async function deliver(ctx: Context, options: ArtifactsSyncOptions, remote: SyncRemote): Promise<{ reports: DeliverySliceReport[]; problem?: string }> {
  const credentials = requireCredentials(options);
  const reports: DeliverySliceReport[] = [];
  let problem: string | undefined;
  const repository = repositoryIdentity(remote);
  for (let slice = 0; slice < 8; slice += 1) {
    const report = await runDeliverySlice({
      store: ctx.store, transport: ctx.transport, snapshots: snapshotLoader(ctx), now: ctx.now, maxMs: 120_000, maxRepositories: 1, leaseMs: 120_000,
      destinations: { resolve: async (key) => {
        if (key !== REPOSITORY_KEY) return null;
        try { return { repository, credential: await credentials.issue(repository, "write") }; } catch (error) {
          problem = `Could not get a write token: ${(error as Error).message}`;
          throw error;
        }
      } },
    });
    reports.push(report);
    if (report.outcome === "idle" || report.outcome === "disabled") break;
    const front = outstanding(await ctx.store.read(), REPOSITORY_KEY)[0];
    if (!front || !["queued", "unknown"].includes(front.state)) break;
  }
  return { reports, ...(problem ? { problem } : {}) };
}

/** Moves the base to the newest delivered commit and returns the push outcome. */
async function settle(ctx: Context, digest: string, { reports, problem }: { reports: DeliverySliceReport[]; problem?: string }): Promise<PushResult> {
  const state = await ctx.store.mutate(state => {
    const delivered = state.jobs.filter(job => job.state === "delivered" && job.receipt && !job.abandoned).sort((a, b) => a.intent.sequence - b.intent.sequence).at(-1);
    if (delivered && (!state.base || state.repos[REPOSITORY_KEY]?.head === delivered.receipt!.commit)) state.base = { commit: delivered.receipt!.commit, digest: delivered.intent.snapshotDigest };
    return state;
  });
  const front = outstanding(state, REPOSITORY_KEY)[0];
  const action: PushResult["action"] = !front ? "delivered" : front.state === "conflict" ? "conflict" : ["failed", "repository-capacity", "account-capacity"].includes(front.state) ? "failed" : "pending";
  return { action, digest, ...(state.base ? { commit: state.base.commit } : {}), jobs: summarize(state), reports, ...(problem && action !== "delivered" ? { problem } : {}) };
}

export async function syncStatus(options: ArtifactsSyncOptions & { remote?: boolean }): Promise<SyncStatus> {
  const ctx = context(options);
  await recoverSwap(ctx.directory).catch(() => undefined);
  const state = await ctx.store.read();
  let captured: CapturedData | null = null;
  if (await exists(ctx.config.paths.data)) {
    try {
      captured = await underLease(ctx.config, () => captureData({ dataRoot: ctx.config.paths.data, layout: ctx.layout, previous: new Map(state.assignments) }));
    } catch (error) {
      if (!(error instanceof ArtifactsSyncError && error.code === "authoring-busy")) throw error;
    }
  }
  const missingAssets = captured ? (await readVerifiedAssets(captured.manifest.assets.assets, ctx.assetStore)).problems : [];
  const status: SyncStatus = {
    dataRoot: ctx.config.paths.data, syncDirectory: ctx.directory, remote: state.remote, base: state.base,
    localDigest: captured?.digest ?? null,
    local: !captured ? "busy" : !state.base ? "no-base" : captured.digest === state.base.digest ? "clean" : "changed",
    jobs: summarize(state).filter(job => job.state !== "delivered"), missingAssets, backups: state.backups,
  };
  if (options.remote && state.remote) {
    const repository = repositoryIdentity(state.remote);
    const source = await (options.remoteSource ?? nativeGitSource())(repository, await requireCredentials(options).issue(repository, "read"));
    try { status.remoteHead = await source.head(); } finally { await source.close(); }
    status.remoteState = status.remoteHead === null ? "empty" : status.remoteHead === state.base?.commit ? "same" : "ahead";
  }
  return status;
}

/** Records the remote for this data root. Changing it is allowed only before any history exists. */
export async function setSyncRemote(options: ArtifactsSyncOptions, remote: SyncRemote): Promise<void> {
  const ctx = context(options);
  await withSyncLock(ctx.directory, () => ctx.store.mutate(state => {
    if (state.remote && state.remote.url !== remote.url && (state.base || state.jobs.length)) {
      throw new ArtifactsSyncError("invalid-request", `This data root already syncs with ${state.remote.url}. Clone the other remote into a new data directory instead.`);
    }
    state.remote = remote;
  }));
}

/**
 * Captures a checkpoint under the authoring lease and delivers it. With
 * `onTop`, abandons conflicting intents and commits the local data on top of
 * the current remote head: the remote's commits stay in history.
 */
export async function syncPush(options: ArtifactsSyncOptions & { onTop?: boolean; message?: string }): Promise<PushResult> {
  const ctx = context(options);
  return withSyncLock(ctx.directory, async () => {
    await recoverSwap(ctx.directory);
    const initial = await ctx.store.read();
    const remote = initial.remote;
    if (!remote) throw new ArtifactsSyncError("not-configured", "No remote is configured for this data root. Run `zudo-composer sync push --remote <url>` once.");
    const captured = await underLease(ctx.config, () => captureData({ dataRoot: ctx.config.paths.data, layout: ctx.layout, previous: new Map(initial.assignments) }));
    if (outstanding(initial, REPOSITORY_KEY).some(job => job.state === "unknown")) await deliver(ctx, options, remote);
    let state = await ctx.store.read();
    const pending = outstanding(state, REPOSITORY_KEY);
    if (options.onTop) {
      if (pending.some(job => ["leased", "dispatched", "unknown"].includes(job.state))) throw new ArtifactsSyncError("pending-delivery", "An earlier push is still unresolved; retry once it is reconciled.");
      const repository = repositoryIdentity(remote);
      const observed = await ctx.transport.readRemoteHead(repository, await requireCredentials(options).issue(repository, "write"));
      if (!observed.expectedShape) throw new ArtifactsSyncError("invalid-remote", "The remote does not have the expected single main branch.");
      state = await ctx.store.mutate(state => {
        for (const job of outstanding(state, REPOSITORY_KEY)) job.abandoned = "on-top";
        (state.repos[REPOSITORY_KEY] ??= { head: null, lease: null }).head = observed.head;
        return state;
      });
    } else if (pending[0] && pending[0].state !== "conflict" && pending[0].state !== "queued") {
      await ctx.store.operatorRetry(REPOSITORY_KEY);
      state = await ctx.store.read();
    }
    const latest = outstanding(state, REPOSITORY_KEY).at(-1);
    const remoteHead = state.repos[REPOSITORY_KEY]?.head ?? null;
    const unchanged = latest ? latest.intent.snapshotDigest === captured.digest : (state.base?.digest === captured.digest && state.base.commit === remoteHead);
    if (unchanged && !latest) return { action: "unchanged", digest: captured.digest, ...(state.base ? { commit: state.base.commit } : {}), jobs: [], reports: [] };
    if (!unchanged) {
      await persistSnapshot(ctx, captured);
      const at = Math.floor(ctx.now() / 1000);
      await ctx.store.mutate(state => {
        const sequence = ++state.sequence;
        const intent: DeliveryIntent = {
          operationId: randomUUID(), repositoryKey: REPOSITORY_KEY, destinationGeneration: 0, sequence,
          ownershipScope: "local", aggregateId: REPOSITORY_KEY, sourceRevision: captured.digest, snapshotRef: captured.digest, snapshotDigest: captured.digest,
          author: { ...SYNC_AUTHOR, timestamp: at, timezone: "+0000" }, committer: { ...SYNC_AUTHOR, timestamp: at, timezone: "+0000" },
          message: options.message?.trim() || (options.onTop ? "Composer checkpoint (kept local data on top of the remote)" : "Composer checkpoint"),
          trailers: [{ key: "Composer-Snapshot", value: captured.digest }],
        };
        state.jobs.push({ intent, state: "queued", retryAt: null, receipt: null, errorClass: null, attempts: 0 });
        state.assignments = [...captured.assignments].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      });
    }
    if (options.onTop) await ctx.store.mutate(state => { state.base = null; });
    return settle(ctx, captured.digest, await deliver(ctx, options, remote));
  });
}

async function fetchCheckpoint(ctx: Context, options: ArtifactsSyncOptions, remote: SyncRemote) {
  const repository = repositoryIdentity(remote);
  const source = await (options.remoteSource ?? nativeGitSource())(repository, await requireCredentials(options).issue(repository, "read"));
  try {
    const head = await source.head();
    if (!head) return null;
    return await readRemoteCheckpoint(source, head);
  } finally { await source.close(); }
}

/** Local immutable versions first (same bytes, verified), then the shared asset store. */
function localFirstStore(ctx: Context, dataRoot: string): AssetByteStore {
  const local = (asset: AssetEntry) => join(dataRoot, ...asset.path.slice("data/".length).split("/"));
  return {
    async read(asset) {
      try { return new Uint8Array(await readFile(local(asset))); } catch { return ctx.assetStore.read(asset); }
    },
    write: (asset, bytes) => ctx.assetStore.write(asset, bytes),
  };
}

async function stage(ctx: Context, options: ArtifactsSyncOptions, checkpoint: NonNullable<Awaited<ReturnType<typeof fetchCheckpoint>>>, assets: AssetByteStore) {
  const decoded = decodeTree(checkpoint.files);
  const sortedLayout = (layout: object) => JSON.stringify(Object.entries(layout).sort(([a], [b]) => a < b ? -1 : 1));
  if (sortedLayout(decoded.descriptor.layout) !== sortedLayout(ctx.layout)) {
    throw new ArtifactsSyncError("unsupported-layout", `The remote data layout ${JSON.stringify(decoded.descriptor.layout)} differs from this host's ${JSON.stringify(ctx.layout)}.`);
  }
  const verified = await readVerifiedAssets(decoded.assets, assets);
  if (verified.problems.length) throw new ArtifactsSyncError("missing-assets", `Asset bytes are missing or differ: ${verified.problems.map(problem => `${problem.id} (${problem.problem})`).join(", ")}.`, verified.problems);
  const staging = join(ctx.directory, `staging-${stamp(ctx.now())}-${randomUUID().slice(0, 8)}`);
  try {
    await writeDecodedData(staging, decoded, verified.bytes);
    const recaptured = await captureData({ dataRoot: staging, layout: ctx.layout, previous: decoded.assignments });
    if ((await captureTree(recaptured)).root !== checkpoint.tree) throw new ArtifactsSyncError("integrity", "The staged data does not reproduce the remote tree; nothing was changed.");
    await options.validate?.(stagedConfig(ctx.config, staging));
    // Readers may leave locks behind; the staged state itself must be unchanged.
    if ((await captureData({ dataRoot: staging, layout: ctx.layout, previous: decoded.assignments })).digest !== recaptured.digest) throw new ArtifactsSyncError("integrity", "Validation changed the staged data.");
    return { staging, recaptured };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Fast-forwards the local data root to the remote head. Refuses when the local
 * data changed since the recorded base, unless `discardLocal` is set; then the
 * current data root is kept as a timestamped backup first.
 */
export async function syncPull(options: ArtifactsSyncOptions & { discardLocal?: boolean }): Promise<PullResult> {
  const ctx = context(options);
  return withSyncLock(ctx.directory, async () => {
    await recoverSwap(ctx.directory);
    const state = await ctx.store.read();
    const remote = state.remote;
    if (!remote) throw new ArtifactsSyncError("not-configured", "No remote is configured for this data root.");
    return underLease(ctx.config, async () => {
      const local = await captureData({ dataRoot: ctx.config.paths.data, layout: ctx.layout, previous: new Map(state.assignments) });
      const pending = outstanding(state, REPOSITORY_KEY);
      if (!options.discardLocal) {
        if (pending.length) throw new ArtifactsSyncError("pending-delivery", `${pending.length} checkpoint(s) are not delivered (${pending.map(job => job.state).join(", ")}). Push them, or pull --discard-local to take the remote instead.`);
        if (!state.base) throw new ArtifactsSyncError("diverged", "This data root has no sync base. Pull --discard-local to replace it with the remote, or clone into a new data directory.");
        if (local.digest !== state.base.digest) throw new ArtifactsSyncError("dirty", "Local data changed since the last push or pull. Push --on-top to keep yours, or pull --discard-local to take the remote.");
      }
      const checkpoint = await fetchCheckpoint(ctx, options, remote);
      if (!checkpoint) throw new ArtifactsSyncError("invalid-remote", "The remote has no checkpoint yet.");
      if (!options.discardLocal && checkpoint.commit === state.base!.commit) return { action: "up-to-date", commit: checkpoint.commit, digest: local.digest };
      const { staging, recaptured } = await stage(ctx, options, checkpoint, localFirstStore(ctx, ctx.config.paths.data));
      const createdAt = new Date(ctx.now()).toISOString();
      const reason = options.discardLocal ? "discard-local" : "pull";
      const backup = join(ctx.directory, "backups", `${stamp(ctx.now())}-${reason}`, basename(ctx.config.paths.data));
      await swapIn(options, ctx.directory, { dataRoot: ctx.config.paths.data, staging, backup });
      await ctx.store.mutate(state => {
        for (const job of outstanding(state, REPOSITORY_KEY)) job.abandoned = "discard-local";
        (state.repos[REPOSITORY_KEY] ??= { head: null, lease: null }).head = checkpoint.commit;
        state.base = { commit: checkpoint.commit, digest: recaptured.digest };
        state.assignments = [...recaptured.assignments].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        state.backups.push({ path: backup, createdAt, reason, digest: local.digest });
      });
      return { action: "pulled", commit: checkpoint.commit, digest: recaptured.digest, backup };
    });
  });
}

/** Creates the configured (absent) data root from the remote head. */
export async function syncClone(options: ArtifactsSyncOptions & { remote: SyncRemote }): Promise<PullResult> {
  const ctx = context(options);
  if (await exists(ctx.config.paths.data)) throw new ArtifactsSyncError("target-exists", `Clone writes only into an absent data root; ${ctx.config.paths.data} exists.`);
  return withSyncLock(ctx.directory, async () => {
    const existing = await ctx.store.read();
    if (existing.base || existing.jobs.length || (existing.remote && existing.remote.url !== options.remote.url)) {
      throw new ArtifactsSyncError("target-exists", `Clone needs a fresh sync directory; ${ctx.directory} already holds sync history.`);
    }
    const checkpoint = await fetchCheckpoint(ctx, options, options.remote);
    if (!checkpoint) throw new ArtifactsSyncError("invalid-remote", "The remote has no checkpoint yet; push from an existing data root first.");
    const { staging, recaptured } = await stage(ctx, options, checkpoint, ctx.assetStore);
    if (await exists(ctx.config.paths.data)) { await rm(staging, { recursive: true, force: true }); throw new ArtifactsSyncError("target-exists", `${ctx.config.paths.data} appeared during clone; nothing was changed.`); }
    await mkdir(dirname(ctx.config.paths.data), { recursive: true });
    await rename(staging, ctx.config.paths.data);
    await ctx.store.mutate(state => {
      state.remote = options.remote;
      (state.repos[REPOSITORY_KEY] ??= { head: null, lease: null }).head = checkpoint.commit;
      state.base = { commit: checkpoint.commit, digest: recaptured.digest };
      state.assignments = [...recaptured.assignments].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    });
    return { action: "cloned", commit: checkpoint.commit, digest: recaptured.digest };
  });
}
