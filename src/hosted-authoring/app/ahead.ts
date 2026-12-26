// What the opening editor asks the CMS first, asked while the editor's own code is still loading.
import { FILE_PROVIDER_OPERATION_HEADER, FILE_PROVIDER_WORKSPACE_HEADER } from "../../shared/file-provider/protocol";
import { HOSTED_ASSET_HEADERS } from "../asset-protocol";

function question(url: string, init?: RequestInit): string {
  const headers = new Headers(init?.headers);
  return [url, headers.get(FILE_PROVIDER_OPERATION_HEADER), headers.get(HOSTED_ASSET_HEADERS.operation)].join(" ");
}

/**
 * Asks the first questions now, and answers with a `fetch` whose first request for each of them takes the answer that
 * is already on its way. Every other request goes to the server, and so does one whose answer was lost.
 */
export function askAhead({ authoringBase, workspaceId }: { authoringBase: string; workspaceId: string }, network: typeof fetch): typeof fetch {
  const post = (headers: Record<string, string>, body: string): RequestInit => ({ method: "POST", headers: { "content-type": "application/json", ...headers }, body });
  const first: [string, RequestInit][] = [
    [`${authoringBase}/providers/content`, post({ [FILE_PROVIDER_OPERATION_HEADER]: "read-all", [FILE_PROVIDER_WORKSPACE_HEADER]: workspaceId }, "")],
    [`${authoringBase}/providers/assets`, post({ [HOSTED_ASSET_HEADERS.operation]: "initialize" }, "{}")],
    [`${authoringBase}/publish/access`, {}],
    [`${authoringBase}/published-content`, {}],
  ];
  const answers = new Map(first.map(([url, init]) => {
    const answer = network(url, { ...init, credentials: "same-origin", cache: "no-store" });
    answer.catch(() => undefined);
    return [question(url, init), answer];
  }));
  return (input, init) => {
    const asked = question(String(input), init);
    const answer = answers.get(asked);
    answers.delete(asked);
    return answer ? answer.catch(() => network(input, init)) : network(input, init);
  };
}
