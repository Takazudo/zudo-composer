import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GitObjectId, RepositoryIdentity, TransportCredential } from "@takazudo/zudo-artifacts-store";
import { ArtifactsSyncError } from "./inventory";

export interface RemoteObject { type: "blob" | "tree" | "commit" | "tag"; content: Uint8Array }

/** Read access to one fetched remote: its branch head and its objects. */
export interface RemoteSnapshotSource {
  head(): Promise<GitObjectId | null>;
  object(id: GitObjectId): Promise<RemoteObject | null>;
  close(): Promise<void>;
}

/** Opens a read-only view of a remote with a short-lived read credential. */
export type RemoteSourceFactory = (repository: RepositoryIdentity, credential: TransportCredential) => Promise<RemoteSnapshotSource>;

export interface RemoteCheckpoint {
  commit: GitObjectId;
  tree: GitObjectId;
  parents: GitObjectId[];
  /** Tree path -> exact blob bytes, every object id verified. */
  files: Map<string, Uint8Array>;
}

const decoder = new TextDecoder();
const OBJECT_ID = /^[0-9a-f]{40}$/;
export function gitObjectId(type: string, content: Uint8Array): GitObjectId {
  return createHash("sha1").update(`${type} ${content.byteLength}\0`).update(content).digest("hex");
}

export function parseCommit(content: Uint8Array): { tree: GitObjectId; parents: GitObjectId[] } {
  const text = decoder.decode(content);
  const header = text.slice(0, text.indexOf("\n\n") === -1 ? text.length : text.indexOf("\n\n")).split("\n");
  const tree = header[0]?.startsWith("tree ") ? header[0].slice(5) : "";
  const parents = header.slice(1).filter(line => line.startsWith("parent ")).map(line => line.slice(7));
  if (!OBJECT_ID.test(tree) || parents.some(parent => !OBJECT_ID.test(parent))) throw new ArtifactsSyncError("invalid-remote", "Remote commit header is malformed.");
  return { tree, parents };
}

export function parseTree(content: Uint8Array): { mode: string; name: string; id: GitObjectId }[] {
  const entries: { mode: string; name: string; id: GitObjectId }[] = [];
  let offset = 0;
  while (offset < content.byteLength) {
    const space = content.indexOf(0x20, offset);
    const nul = content.indexOf(0, space);
    if (space < 0 || nul < 0 || nul + 21 > content.byteLength) throw new ArtifactsSyncError("invalid-remote", "Remote tree object is malformed.");
    entries.push({ mode: decoder.decode(content.subarray(offset, space)), name: new TextDecoder("utf-8", { fatal: true }).decode(content.subarray(space + 1, nul)), id: Buffer.from(content.subarray(nul + 1, nul + 21)).toString("hex") });
    offset = nul + 21;
  }
  return entries;
}

/** Reads one commit's full tree, verifying every object id it touches. */
export async function readRemoteCheckpoint(source: RemoteSnapshotSource, commit: GitObjectId): Promise<RemoteCheckpoint> {
  const load = async (id: GitObjectId, type: RemoteObject["type"]) => {
    const object = await source.object(id);
    if (!object) throw new ArtifactsSyncError("invalid-remote", `Remote object ${id} is missing.`);
    if (object.type !== type || gitObjectId(object.type, object.content) !== id) throw new ArtifactsSyncError("integrity", `Remote object ${id} failed verification.`);
    return object.content;
  };
  const { tree, parents } = parseCommit(await load(commit, "commit"));
  const files = new Map<string, Uint8Array>();
  const walk = async (id: GitObjectId, prefix: string) => {
    for (const entry of parseTree(await load(id, "tree"))) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.mode === "40000") await walk(entry.id, path);
      else if (entry.mode === "100644" || entry.mode === "100755") files.set(path, await load(entry.id, "blob"));
      else throw new ArtifactsSyncError("invalid-remote", `Remote tree has an unsupported entry (${entry.mode}) at ${path}.`);
    }
  };
  await walk(tree, "");
  return { commit, tree, parents, files };
}

export interface NativeGitSourceOptions { caFile?: string; scratchDir?: string; timeoutMs?: number }

/**
 * Fetches `refs/heads/main` with the real `git` into a disposable bare
 * repository with `git` from PATH. The credential travels in the environment (`GIT_CONFIG_*`),
 * never on the command line or in any file, and no user Git config is read.
 */
export function nativeGitSource(options: NativeGitSourceOptions = {}): RemoteSourceFactory {
  return async (repository, credential) => {
    const scratch = await mkdtemp(join(options.scratchDir ?? tmpdir(), "zudo-composer-sync-fetch-"));
    const home = join(scratch, "home");
    const bare = join(scratch, "repo.git");
    await mkdir(home);
    const config: [string, string][] = [["credential.helper", ""], ["protocol.version", "2"], ["core.askPass", ""], ["http.extraHeader", `Authorization: Bearer ${credential.token}`]];
    if (options.caFile) config.push(["http.sslCAInfo", options.caFile]);
    const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: home, XDG_CONFIG_HOME: join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", LANG: "C", GIT_CONFIG_COUNT: String(config.length) };
    config.forEach(([key, value], index) => { env[`GIT_CONFIG_KEY_${index}`] = key; env[`GIT_CONFIG_VALUE_${index}`] = value; });
    const invokeGit = (args: string[], input?: string) => new Promise<{ code: number | null; stdout: Buffer; stderr: string }>((resolve, reject) => {
      const child = spawn("git", args, { cwd: scratch, env, stdio: ["pipe", "pipe", "pipe"], timeout: options.timeoutMs ?? 120_000, killSignal: "SIGKILL" });
      const out: Buffer[] = []; const err: Buffer[] = [];
      child.stdout.on("data", chunk => out.push(chunk));
      child.stderr.on("data", chunk => err.push(chunk));
      child.on("error", reject);
      child.on("close", code => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString("utf8").replaceAll(credential.token, "[redacted]") }));
      child.stdin.end(input ?? "");
    });
    const close = () => rm(scratch, { recursive: true, force: true });
    try {
      if ((await invokeGit(["init", "--bare", "--quiet", bare])).code !== 0) throw new ArtifactsSyncError("invalid-remote", "Could not create a scratch repository.");
      const fetched = await invokeGit(["--git-dir", bare, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", repository.remote, "+refs/heads/main:refs/remotes/origin/main"]);
      let head: GitObjectId | null = null;
      if (fetched.code !== 0) {
        if (!/couldn't find remote ref|could not find remote ref/i.test(fetched.stderr)) {
          throw new ArtifactsSyncError(/401|403|auth/i.test(fetched.stderr) ? "credential" : "invalid-remote", `git fetch failed: ${fetched.stderr.trim().split("\n").at(-1) ?? "unknown error"}`);
        }
      } else {
        const resolved = await invokeGit(["--git-dir", bare, "rev-parse", "--verify", "refs/remotes/origin/main^{commit}"]);
        head = resolved.code === 0 ? resolved.stdout.toString("utf8").trim() : null;
      }
      const objects = new Map<string, RemoteObject>();
      if (head) {
        const all = await invokeGit(["--git-dir", bare, "cat-file", "--batch-all-objects", "--batch"]);
        if (all.code !== 0) throw new ArtifactsSyncError("invalid-remote", "Could not read fetched objects.");
        const bytes = all.stdout;
        let offset = 0;
        while (offset < bytes.byteLength) {
          const newline = bytes.indexOf(0x0a, offset);
          const [id, type, size] = bytes.subarray(offset, newline).toString("utf8").split(" ");
          const length = Number(size);
          objects.set(id!, { type: type as RemoteObject["type"], content: new Uint8Array(bytes.subarray(newline + 1, newline + 1 + length)) });
          offset = newline + 1 + length + 1;
        }
      }
      return { head: async () => head, object: async (id) => objects.get(id) ?? null, close };
    } catch (error) {
      await close();
      throw error;
    }
  };
}
