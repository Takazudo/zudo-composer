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

export async function runStdio(proc) {
  const root = await realpath(proc.cwd());
  const entry = join(root, "composer.mcp.mjs");
  if (!(await lstat(entry)).isFile() || await realpath(entry) !== entry) throw new Error("Invalid configuration");
  const config = await import(pathToFileURL(entry).href);
  const session = config.drafts ? await (await import("./draft.mjs")).draftSession(config) : await readSession(config);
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
