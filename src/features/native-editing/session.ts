import { AUTHORING_READ_HEADER, retryAuthoringRead } from "../../shared/authoring-read-retry";
import { strangeAnswerMessage, transportFailureMessage } from "../../shared/coordination-error";
import { fileProviderConfig } from "virtual:composer-file-provider-config";
import { createFrameInputGuard } from "./frame-input-guard";
import { installAuthoringFetch } from "../../shared/authoring-fetch";
import { createNativeReloadHold } from "./reload-hold";
import { nativeBrowserOwner, type NativeBrowserOwner } from "./session-owner";

const config = fileProviderConfig?.nativeEditing;
const hot = import.meta.hot;
const coordinated = !!(import.meta.env.DEV && config && hot && typeof window !== "undefined");
export const nativeEditingAvailable = coordinated && ["/", "/composer", "/content", "/mapping", "/sitemapper", "/assets"].includes(window.location.pathname) && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const ownership = coordinated ? nativeBrowserOwner(globalThis as typeof globalThis & { [key: symbol]: NativeBrowserOwner | undefined }, config!.capability, () => "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (value) =>
  (Number(value) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(value) / 4)))).toString(16))) : null;
const clientId = ownership?.owner.clientId ?? "";
let epoch = ownership?.owner.epoch ?? -1, connected = false, frozen = false, inputLocked = false, enrolled = false;
// Set while the server refuses binds because a coordination round is in flight;
// readers treat that as retriable `authoring-busy`, never as a dead dev server.
let bindBusy = false, rebindTimer: ReturnType<typeof setTimeout> | undefined;
let missed = false;
let isPending = () => true;
let flushPending = async () => false;
const waiting = new Set<(ready: boolean) => void>();
const frameInput = coordinated ? createFrameInputGuard(() => document.getElementById("app"), window, config!.pack) : null;
const reloadHold = createNativeReloadHold();
const settle = (ready: boolean) => { for (const finish of waiting) finish(ready); waiting.clear(); };
const freeze = (value: boolean, blockRequests = value) => {
  inputLocked = value;
  frozen = blockRequests;
  const route = document.getElementById("app");
  if (route) route.inert = value;
  frameInput?.lock(value);
  window.dispatchEvent(new CustomEvent("native-authoring-freeze", { detail: value }));
};
/** The store that was saved, "source" for the site's code, nothing when it could be anything. */
const invalidated = (store?: string) => window.dispatchEvent(new CustomEvent("native-authoring-invalidated", { detail: store ?? null }));
const bind = () => {
  if (!enrolled) return;
  if (ownership?.changedServer) {
    connected = false; settle(false);
    window.dispatchEvent(new CustomEvent("native-authoring-stale"));
    return;
  }
  hot?.send("native:bind", { clientId, capability: config!.capability, epoch: epoch < 0 ? null : epoch });
};
if (coordinated) {
  hot!.on("native:bound", (message: { clientId: string; epoch: number }) => {
    if (ownership?.changedServer || message.clientId !== clientId || !Number.isSafeInteger(message.epoch)) return;
    if (epoch >= 0 && epoch !== message.epoch) { connected = false; settle(false); window.dispatchEvent(new CustomEvent("native-authoring-stale")); return; }
    bindBusy = false; epoch = message.epoch; ownership!.owner.epoch = epoch; connected = true; settle(true);
    // Nothing told this tab what changed while it was away.
    if (missed) invalidated();
    missed = false;
  });
  hot!.on("native:unavailable", (message: { clientId: string; reason?: string }) => {
    if (message.clientId !== clientId) return;
    bindBusy = message.reason === "authoring-busy";
    settle(false);
    if (message.reason === "stale-browser") {
      connected = false; freeze(false);
      window.dispatchEvent(new CustomEvent("native-authoring-stale"));
    } else if (rebindTimer === undefined) rebindTimer = setTimeout(() => { rebindTimer = undefined; bind(); }, 1000);
  });
  hot!.on("native:challenge", async (message: { challenge: string; epoch: number; phase: "prepare" | "freeze" }) => {
    if (!connected || message.epoch !== epoch || !/^[a-f0-9-]{36}$/.test(message.challenge)) return;
    let clean = false;
    if (message.phase === "prepare") {
      // Stop new keystrokes before flushing debounced props. Provider admission
      // stays open until every tab has flushed; the server then drains/freezes it.
      // Do not blur an explicit-save inline editor or discard its DOM draft.
      if (!frameInput?.busy()) {
        freeze(true, false);
        try { clean = await frameInput!.settled() && await flushPending() && !isPending(); } catch { clean = false; }
      }
    }
    else if (message.phase === "freeze") { freeze(true); clean = await frameInput!.settled() && !isPending(); }
    if (connected && epoch === message.epoch) hot!.send("native:answer", { clientId, challenge: message.challenge, epoch, clean });
  });
  hot!.on("native:resume", (message: { epoch: number }) => {
    if (!Number.isSafeInteger(message.epoch) || message.epoch < epoch) return;
    if (message.epoch !== epoch) {
      connected = false;
      // The server invalidates old write epochs. Reopen actual records, never
      // stamp a stale structural draft with a fresh epoch. Pending native input
      // and server plan references are retained separately in sessionStorage.
      // Only a continuously locked tab can prove no new DOM/debounced input
      // appeared after preparation. Disconnects unlock input and lose that proof.
      reloadHold.afterSettlement(() => {
        if (inputLocked && !isPending() && !frameInput?.busy()) { window.location.reload(); return true; }
        freeze(false); window.dispatchEvent(new CustomEvent("native-authoring-stale"));
        return false;
      });
    } else freeze(false);
  });
  hot!.on("vite:ws:disconnect", () => { connected = false; missed = true; bindBusy = false; settle(false); freeze(false); window.dispatchEvent(new CustomEvent("native-authoring-disconnected")); });
  hot!.on("native:invalidated", (message: { store?: string }) => invalidated(message.store ?? "source"));
  hot!.on("vite:ws:connect", bind);
}
export function attachNativeAuthoringState(pending: () => boolean, flush: () => Promise<boolean>): () => void {
  isPending = pending; flushPending = flush; enrolled = true; if (coordinated) bind();
  return () => { if (isPending === pending) isPending = () => true; };
}
async function ready(signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!coordinated) return;
  enrolled = true;
  if (frozen) throw Object.assign(new Error("Authoring is reconciling. Input is retained."), { code: "authoring-busy" });
  const online = connected || await new Promise<boolean>(resolve => {
    const abort = () => finish(false);
    const finish = (value: boolean) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); waiting.delete(finish); resolve(value); };
    // A scheduled rebind will settle this wait; sending another bind now only adds a refusal.
    const timer = setTimeout(() => finish(false), 5000); waiting.add(finish); signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort(); else if (rebindTimer === undefined) bind();
  });
  if (!online && bindBusy) throw Object.assign(new Error("Authoring coordination is settling another tab's operation. Waiting to reconnect; input is retained."), { code: "authoring-busy" });
  if (!online) throw new Error("Authoring coordination is disconnected. No write was sent.");
}
const authoringFetch: typeof fetch = async (input, init) => {
  if (!coordinated) return globalThis.fetch(input, init);
  const readOnly = new Headers(init?.headers).get(AUTHORING_READ_HEADER) === "1";
  let requestEpoch = epoch;
  return retryAuthoringRead(input, init, async signal => {
    if (readOnly && requestEpoch >= 0 && (!connected || epoch !== requestEpoch)) throw Object.assign(new Error("Authoring session changed. Reopen current records."), { code: "stale-browser" });
    await ready(signal);
    if (requestEpoch < 0) requestEpoch = epoch;
    if (readOnly && epoch !== requestEpoch) throw Object.assign(new Error("Authoring revision changed."), { code: "stale-browser" });
    const headers = new Headers(init?.headers);
    headers.set("x-zudo-native-client", clientId); headers.set("x-zudo-native-epoch", String(epoch));
    return globalThis.fetch(input, { ...init, headers, signal });
  });
};
if (coordinated) {
  const reset = installAuthoringFetch(authoringFetch);
  hot!.dispose(() => { hot!.send("native:unbind", { clientId, capability: config!.capability }); connected = false; settle(false); reset(); freeze(false); window.dispatchEvent(new CustomEvent("native-authoring-disconnected")); frameInput?.dispose(); });
}
export const hostDocumentAvailable = nativeEditingAvailable && config?.hostDocument === true;

/** The server's own answer that it cannot do what was asked. */
class SiteRefusal extends Error {
  constructor(message: string, readonly code: string | undefined) { super(message); }
}

/** Asks the local server about the site it serves. Reads only, and never disturbs what is being typed. */
export async function readNativeSite<T>(operation: "page-document" | "published-content" | "site-file-uses", input: unknown, signal?: AbortSignal): Promise<T> {
  if (!nativeEditingAvailable) throw new Error("This editor has no local authoring server.");
  try {
    await ready(signal);
    const requestEpoch = epoch;
    const unchanged = () => { if (!connected || epoch !== requestEpoch) throw Object.assign(new Error("Authoring session changed."), { code: "stale-browser" }); };
    const init = { method: "POST", credentials: "same-origin" as const, redirect: "error" as const, signal: signal ?? null, headers: { "content-type": "application/json", "x-zudo-native-client": clientId, "x-zudo-native-capability": config!.capability, "x-zudo-native-epoch": String(requestEpoch), [AUTHORING_READ_HEADER]: "1" }, body: JSON.stringify({ operation, input }) };
    const response = await retryAuthoringRead(config!.endpoint, init, async attempt => {
      await ready(attempt);
      unchanged();
      return globalThis.fetch(config!.endpoint, { ...init, signal: attempt ?? null });
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw new SiteRefusal(body?.error?.message ?? strangeAnswerMessage(response.status), body?.error?.code);
    unchanged();
    return body.result as T;
  } catch (cause) {
    signal?.throwIfAborted();
    throw cause instanceof SiteRefusal ? cause : new Error(transportFailureMessage(cause), { cause });
  }
}
