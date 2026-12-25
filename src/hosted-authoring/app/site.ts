// The site's own pages and the published Content for the hosted editor, read from the hosted authoring server: the
// same two reads the local editor makes of its dev server (`page-document`, `published-content`).
import type { ContentPublishing, PublishedContent, PublishPlan } from "../../app/provider-integration";
import { CONTENT_PROVIDERS } from "../../content/library/types";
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

interface ServerPlan { digest: string; entries: { entry: { providerId: string; modelId: string; recordId: string }; change: "added" | "changed" | "removed"; fields: string[] }[] }

/**
 * Publishing from the editor, or null when the server has no publish target. Every member plans, and the server's `publish` check decides who may apply. The plan
 * names the hosted store's provider; the editor knows the workspace's one, so each Entry is renamed to it.
 */
export async function hostedPublishing(authoringBase: string, fetchImpl: typeof fetch = fetch): Promise<ContentPublishing | null> {
  const url = `${base(authoringBase)}/publish`;
  const post = (path: string, body?: unknown) => fetchImpl(`${url}/${path}`, {
    method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
  });
  const access = await fetchImpl(`${url}/access`, { credentials: "same-origin" });
  // A server without a publish target has no publish routes: the editor then offers no Publish.
  if (access.status === 404) return null;
  const { canPublish } = await answer<{ canPublish: boolean }>(access, "Reading publish access");
  return {
    canPublish: canPublish === true,
    async plan(): Promise<PublishPlan> {
      const plan = await answer<ServerPlan>(await post("plan"), "Planning the publish");
      return {
        digest: plan.digest,
        entries: plan.entries.map(({ entry, change, fields }) => ({ entry: { ...entry, providerId: CONTENT_PROVIDERS.filesystem.id }, change, fields })),
      };
    },
    async apply(digest) { return answer(await post("apply", { digest }), "Publishing"); },
  };
}
