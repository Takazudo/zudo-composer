import { resolve } from "node:path";
import type { GitTransport } from "@takazudo/zudo-artifacts-store";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import type { ResolvedComposerConfig } from "../config/config";
import { createDirectoryAssetByteStore } from "./codec";
import { composerReaderValidator, environmentCredentials } from "./credentials";
import { ArtifactsSyncError } from "./inventory";
import { parseRemoteUrl, setSyncRemote, syncClone, syncPull, syncPush, syncStatus, type ArtifactsSyncOptions } from "./sync";

export interface SyncCliRequest {
  verb: "status" | "push" | "pull" | "clone";
  workspaceRoot?: string;
  remote?: string;
  namespace?: string;
  name?: string;
  onTop?: boolean;
  discardLocal?: boolean;
  checkRemote?: boolean;
  message?: string;
  assetStore?: string;
  transport?: "http" | "native";
}

export const SYNC_USAGE = `Usage: zudo-composer sync <status|push|pull|clone> [options]

  status [--remote]        Compare local data with the recorded base; --remote also reads the remote head.
  push [--remote <url>]    Capture a checkpoint under the authoring lease and deliver it.
       [--on-top]          Keep local data: commit it on top of the current remote head.
       [--message <text>]  Commit subject (default "Composer checkpoint").
  pull [--discard-local]   Fast-forward to the remote head; --discard-local takes the remote and keeps a backup.
  clone <url>              Create the configured, absent data root from the remote head.

Options:
  --root <dir>             Host project root (default: the current directory).
  --namespace <ns> --name <repo>
                           Repository names when the URL is not <origin>/git/<ns>/<repo>.git.
  --asset-store <dir>      Directory holding asset bytes outside Git (default: <dataDir>.zudo-sync/asset-bytes).
  --transport http|native  Push over Git smart HTTP (default) or the native git CLI.

Credentials: ZUDO_COMPOSER_SYNC_TOKEN_URL (POST { namespace, name, scope } -> { token, expiresAt })
or ZUDO_COMPOSER_SYNC_TOKEN. Tokens are never written to disk, Git or output.
`;

export function parseSyncArguments(argv: readonly string[]): SyncCliRequest | { help: true } {
  const [verb, ...rest] = argv;
  if (!verb || verb === "--help" || verb === "-h" || verb === "help") return { help: true };
  if (verb !== "status" && verb !== "push" && verb !== "pull" && verb !== "clone") throw new ArtifactsSyncError("invalid-request", `Unknown sync verb "${verb}".`);
  const request: SyncCliRequest = { verb };
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index]!;
    const value = () => {
      const next = rest[index + 1];
      if (next === undefined || next === "" || next.startsWith("--")) throw new ArtifactsSyncError("invalid-request", `${argument} requires a value.`);
      index += 1;
      return next;
    };
    if (argument === "--help" || argument === "-h") return { help: true };
    else if (argument === "--root") request.workspaceRoot = resolve(value());
    else if (argument === "--namespace") request.namespace = value();
    else if (argument === "--name") request.name = value();
    else if (argument === "--asset-store") request.assetStore = resolve(value());
    else if (argument === "--transport") {
      const transport = value();
      if (transport !== "http" && transport !== "native") throw new ArtifactsSyncError("invalid-request", "--transport is http or native.");
      request.transport = transport;
    } else if (verb === "status" && argument === "--remote") request.checkRemote = true;
    else if (verb === "push" && argument === "--remote") request.remote = value();
    else if (verb === "push" && argument === "--on-top") request.onTop = true;
    else if (verb === "push" && argument === "--message") request.message = value();
    else if (verb === "pull" && argument === "--discard-local") request.discardLocal = true;
    else if (verb === "clone" && !argument.startsWith("-") && request.remote === undefined) request.remote = argument;
    else throw new ArtifactsSyncError("invalid-request", `Unknown or misplaced sync option "${argument}".`);
  }
  if (verb === "clone" && !request.remote) throw new ArtifactsSyncError("invalid-request", "clone requires a remote URL.");
  return request;
}

export interface SyncCliHost {
  composerConfig: ResolvedComposerConfig;
  pack: TrustedComponentPack;
  env?: Record<string, string | undefined>;
  nativeTransport?: () => Promise<GitTransport>;
}

/** Runs one parsed sync request against a loaded host. */
export async function runSync(request: SyncCliRequest, host: SyncCliHost): Promise<unknown> {
  const env = host.env ?? process.env;
  const assetStore = request.assetStore ?? env.ZUDO_COMPOSER_SYNC_ASSET_STORE;
  const options: ArtifactsSyncOptions = {
    composerConfig: host.composerConfig,
    validate: composerReaderValidator(host.pack),
    ...(environmentCredentials(env) ? { credentials: environmentCredentials(env)! } : {}),
    ...(assetStore ? { assetStore: createDirectoryAssetByteStore(resolve(assetStore)) } : {}),
    ...(request.transport === "native" && host.nativeTransport ? { transport: await host.nativeTransport() } : {}),
  };
  const remote = () => parseRemoteUrl(request.remote!, { ...(request.namespace ? { namespace: request.namespace } : {}), ...(request.name ? { name: request.name } : {}) });
  switch (request.verb) {
    case "status": return syncStatus({ ...options, remote: request.checkRemote === true });
    case "push":
      if (request.remote) await setSyncRemote(options, remote());
      return syncPush({ ...options, ...(request.onTop ? { onTop: true } : {}), ...(request.message ? { message: request.message } : {}) });
    case "pull": return syncPull({ ...options, ...(request.discardLocal ? { discardLocal: true } : {}) });
    case "clone": return syncClone({ ...options, remote: remote() });
  }
}
