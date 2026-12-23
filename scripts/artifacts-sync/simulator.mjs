// @ts-check
// Starts the loopback token Worker on Miniflare's local Artifacts simulator.
// Loopback only; it never contacts Cloudflare. Persisted state lives in a
// caller-owned disposable directory.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

/** @param {{ persistDirectory: string }} options */
export async function startArtifactsSimulator({ persistDirectory }) {
  const script = await readFile(resolve(import.meta.dirname, "../../verification/artifacts-sync/token-worker.mjs"), "utf8");
  const miniflare = new Miniflare({
    host: "127.0.0.1", port: 0, resourcePersistencePath: persistDirectory,
    workers: [{ config: {
      name: "zudo-composer-sync-tokens", compatibilityDate: "2026-12-01",
      manifest: { mainModule: "token-worker.mjs", modules: { "token-worker.mjs": { type: "esm", contents: script } } },
      env: { ARTIFACTS: { type: "artifacts", namespace: "default" } },
    } }],
  });
  const url = await miniflare.ready;
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error(`Simulator must listen on loopback, got ${url.hostname}.`);
  /** @param {string} name */
  const createRepository = async (name) => {
    const response = await fetch(new URL("/repos", url), { method: "POST", body: JSON.stringify({ name }) });
    if (!response.ok) throw new Error(`Simulator refused repository ${name}: HTTP ${response.status}`);
    const value = /** @type {{ remote: string }} */ (await response.json());
    if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(value.remote)) throw new Error("Simulator remote is not loopback.");
    return value.remote;
  };
  /** @param {string} name @param {"read" | "write"} scope */
  const token = async (name, scope) => {
    const response = await fetch(new URL("/token", url), { method: "POST", body: JSON.stringify({ name, scope }) });
    if (!response.ok) throw new Error(`Simulator refused a ${scope} token: HTTP ${response.status}`);
    return /** @type {{ token: string, expiresAt: string }} */ (await response.json());
  };
  return { url, tokenUrl: new URL("/token", url).href, createRepository, token, dispose: () => miniflare.dispose() };
}
