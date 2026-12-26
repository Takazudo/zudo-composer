/** Marks a request that only reads, so that it can be sent again. The server does not look at it. */
export const AUTHORING_READ_HEADER = "x-zudo-authoring-read";

/** A read that comes while a save is still being written is sent again until it gets through; anything else is sent once. */
export async function retryAuthoringRead(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  attempt: (signal?: AbortSignal) => Promise<Response>,
  options: { timeoutMs?: number; delayMs?: number } = {},
): Promise<Response> {
  if (new Headers(init?.headers).get(AUTHORING_READ_HEADER) !== "1") return attempt(init?.signal ?? undefined);
  const controller = new AbortController();
  const signal = controller.signal;
  const original = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const abort = () => controller.abort(original?.reason);
  original?.addEventListener("abort", abort, { once: true });
  if (original?.aborted) abort();
  const timeout = setTimeout(() => controller.abort(new DOMException("Authoring read did not settle in time.", "TimeoutError")), options.timeoutMs ?? 120_000);
  try {
    for (;;) {
      signal.throwIfAborted();
      const response = await attempt(signal);
      signal.throwIfAborted();
      if (response.status !== 409 && response.status !== 429) return response;
      const value = await response.clone().json().catch(() => null);
      if (value?.ok !== false || value.error?.code !== "authoring-busy") return response;
      await new Promise<void>((resolve, reject) => {
        const stop = () => { clearTimeout(timer); signal.removeEventListener("abort", stop); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, options.delayMs ?? 250);
        signal.addEventListener("abort", stop, { once: true });
        if (signal.aborted) stop();
      });
    }
  } finally { clearTimeout(timeout); original?.removeEventListener("abort", abort); }
}
