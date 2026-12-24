import { once } from "node:events";
import { realpath, lstat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createMcpDispatcher } from "../hosted-content/mcp.mjs";
import { readSession } from "./read.mjs";

const maximum = 64 * 1024;
async function* messages(stream, limit) {
  let bytes = Buffer.alloc(0), overflow = false;
  for await (const chunk of stream) {
    let offset = 0;
    while (offset < chunk.length) {
      const end = chunk.indexOf(10, offset);
      const part = chunk.subarray(offset, end < 0 ? undefined : end);
      if (bytes.length + part.length > limit) overflow = true;
      if (!overflow) bytes = Buffer.concat([bytes, part]);
      if (end < 0) break;
      yield overflow ? null : bytes.toString("utf8");
      bytes = Buffer.alloc(0);
      overflow = false;
      offset = end + 1;
    }
  }
}

async function openSession(config) {
  try {
    return config.drafts ? await (await import("./draft.mjs")).draftSession(config) : await readSession(config);
  } catch (error) {
    throw new Error(`composer.mcp.mjs opened no session (${error.message}). Its authorize() must return an active, unexpired grant.`, { cause: error });
  }
}

export async function runStdio(proc) {
  const root = await realpath(proc.cwd());
  const entry = join(root, "composer.mcp.mjs");
  const file = await lstat(entry).catch(error => {
    if (error.code === "ENOENT") throw new Error(`no composer.mcp.mjs in ${root}. Run this command in the host directory that has one.`, { cause: error });
    throw error;
  });
  if (!file.isFile() || await realpath(entry) !== entry) throw new Error(`${entry} must be a regular file, not a link.`);
  const config = await import(pathToFileURL(entry).href);
  const session = await openSession(config);
  // The portable core's dispatcher with the connection handshake; this adapter only frames lines.
  const dispatcher = createMcpDispatcher({ lifecycle: "stateful", session, serverInfo: { name: "zudo-composer", version: "1.0.0" } });
  try {
    for await (const line of messages(proc.stdin, config.drafts ? 1450000 : maximum)) {
      let message = null;
      if (line !== null) {
        try { message = JSON.parse(line); }
        catch {
          if (!proc.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n")) await once(proc.stdout, "drain");
          continue;
        }
      }
      const receipt = await dispatcher.receive(message);
      if (receipt.kind === "accepted") continue;
      if (!proc.stdout.write(JSON.stringify(receipt.response) + "\n")) await once(proc.stdout, "drain");
    }
  } finally { session.close?.(); }
}
