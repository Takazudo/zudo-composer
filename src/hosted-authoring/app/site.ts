// The site's own pages and the published Content for the hosted editor, read from the hosted authoring server: the
// same two reads the local editor makes of its dev server (`page-document`, `published-content`).
import type { PublishedContent } from "../../app/provider-integration";
import type { HostPageSource } from "../../app/studio/preview/host-pages";

type Refusal = Error & { code?: string };

async function answer<T>(response: Response, what: string): Promise<T> {
  let body: unknown;
  try { body = await response.json(); } catch { body = undefined; }
  if (response.ok) return body as T;
  const { code, message } = (body && typeof body === "object" ? body : {}) as { code?: unknown; message?: unknown };
  const error: Refusal = new Error(typeof message === "string" ? message : `${what} failed (${response.status}).`);
  if (typeof code === "string") error.code = code;
  throw error;
}

const base = (authoringBase: string) => authoringBase.replace(/\/+$/, "");

/** Each page drawn by the host's renderer on the server, from the saved workspace plus the unsaved Entries. */
export function hostedHostPages(authoringBase: string, fetchImpl: typeof fetch = fetch): HostPageSource {
  return {
    async read({ pathname, entries, without }, signal) {
      const response = await fetchImpl(`${base(authoringBase)}/pages`, {
        method: "POST", signal, credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pathname, entries, without }),
      });
      return (await answer<{ html: string | null }>(response, "The page preview")).html;
    },
  };
}

/** What the live site shows, for the editor's published comparison and publication status. */
export function hostedPublishedContent(authoringBase: string, fetchImpl: typeof fetch = fetch): () => Promise<PublishedContent | null> {
  return async () => (await answer<{ content: PublishedContent | null }>(
    await fetchImpl(`${base(authoringBase)}/published-content`, { credentials: "same-origin" }), "Reading the published Content")).content;
}
