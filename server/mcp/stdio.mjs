import { once } from "node:events";
import { realpath, lstat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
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

const error = (code, message) => ({ error: { code, message } });
const result = value => ({ result: value });
const unavailable = () => error(-32603, "Service unavailable");
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];

export async function runStdio(proc) {
  const root = await realpath(proc.cwd());
  const entry = join(root, "composer.mcp.mjs");
  if (!(await lstat(entry)).isFile() || await realpath(entry) !== entry) throw new Error("Invalid configuration");
  const config = await import(pathToFileURL(entry).href);
  const session = config.drafts ? await (await import("./draft.mjs")).draftSession(config) : await readSession(config);
  let phase = "new";
  const dispatch = async request => {
    const { method, params = {} } = request;
    if (method === "ping") return result({});
    if (method === "initialize" && phase === "new") {
      if (typeof params?.protocolVersion !== "string" || !params?.clientInfo?.name || !params.capabilities) return error(-32602, "Invalid initialization");
      phase = "waiting";
      return result({ protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: { listChanged: false } }, serverInfo: { name: "zudo-composer", version: "1.0.0" } });
    }
    if (phase !== "ready") return error(-32600, "Not initialized");
    if (method === "tools/list") {
      const list = await session.list();
      return list ? result(list) : unavailable();
    }
    if (method !== "tools/call") return error(-32601, "Method not found");
    if (typeof params?.name !== "string") return error(-32602, "Invalid tool name");
    const response = await session.call(params.name, params.arguments === undefined ? {} : params.arguments);
    return result({ isError: !response.ok, structuredContent: response,
      content: [{ type: "text", text: JSON.stringify(response) }] });
  };
  try {
    for await (const line of messages(proc.stdin, config.drafts ? 1450000 : maximum)) {
      let id = null, reply;
      try {
        const request = line === null ? null : JSON.parse(line);
        if (request?.jsonrpc !== "2.0" || typeof request.method !== "string") reply = error(-32600, "Invalid request");
        else if (!Object.hasOwn(request, "id")) {
          if (request.method === "notifications/initialized" && phase === "waiting") phase = "ready";
          continue;
        } else if (typeof request.id !== "string" && !Number.isSafeInteger(request.id)) reply = error(-32600, "Invalid request id");
        else {
          id = request.id;
          try { reply = await dispatch(request); }
          catch { reply = unavailable(); }
        }
      } catch { reply = error(-32700, "Parse error"); }
      if (!proc.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...reply }) + "\n")) await once(proc.stdout, "drain");
    }
  } finally { session.close?.(); }
}
