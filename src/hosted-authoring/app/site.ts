// The site's own pages and the published Content for the hosted editor, read from the hosted authoring server: the
// same two reads the local editor makes of its dev server (`page-document`, `published-content`).
import type { PublishedContent } from "../../app/provider-integration";
import type { HostPageSource } from "../../app/studio/preview/host-pages";
import { strangeAnswerMessage, transportFailureMessage } from "../../shared/coordination-error";

type Refusal = Error & { code?: string };

async function answer<T>(request: Promise<Response>, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try { response = await request; } catch (cause) { signal?.throwIfAborted(); throw new Error(transportFailureMessage(cause), { cause }); }
  let body: unknown;
  try { body = await response.json(); } catch { body = undefined; }
  if (response.ok && body && typeof body === "object") return body as T;
  const { code, message } = (body && typeof body === "object" ? body : {}) as { code?: unknown; message?: unknown };
  const error: Refusal = new Error(typeof message === "string" ? message : strangeAnswerMessage(response.status));
  if (typeof code === "string") error.code = code;
  throw error;
}

const base = (authoringBase: string) => authoringBase.replace(/\/+$/, "");

/** Each page drawn by the host's renderer on the server, from the saved workspace plus the unsaved Entries. */
export function hostedHostPages(authoringBase: string, fetchImpl: typeof fetch = fetch): HostPageSource {
  return {
    async read({ pathname, entries, without }, signal) {
      return (await answer<{ html: string | null }>(fetchImpl(`${base(authoringBase)}/pages`, {
        method: "POST", signal, credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pathname, entries, without }),
      }), signal)).html;
    },
  };
}

/** What the live site shows, for the editor's published comparison and publication status. */
export function hostedPublishedContent(authoringBase: string, fetchImpl: typeof fetch = fetch): () => Promise<PublishedContent | null> {
  return async () => (await answer<{ content: PublishedContent | null }>(
    fetchImpl(`${base(authoringBase)}/published-content`, { credentials: "same-origin" }))).content;
}
