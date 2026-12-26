// @vitest-environment node
import { describe, expect, it } from "vitest";
import { FILE_PROVIDER_OPERATION_HEADER } from "../../../shared/file-provider/protocol";
import { askAhead } from "../ahead";

const CMS = { authoringBase: "/api/authoring", workspaceId: "demo" };
const CONTENT = "/api/authoring/providers/content";
const reading = (operation: string): RequestInit => ({ method: "POST", headers: { [FILE_PROVIDER_OPERATION_HEADER]: operation }, body: "" });

/** A server that numbers its answers and forgets the ones in `lost`. */
function network(lost: ReadonlySet<number> = new Set()) {
  const asked: string[] = [];
  const answer = (async (input: RequestInfo | URL) => {
    const number = asked.push(String(input));
    if (lost.has(number)) throw new TypeError("Failed to fetch");
    return new Response(String(number));
  }) as typeof fetch;
  return { asked, answer };
}

describe("what the opening editor asks ahead", () => {
  it("gives each first request the answer that is on its way, and asks the server for everything else", async () => {
    const { asked, answer } = network();
    const ahead = askAhead(CMS, answer);
    expect(asked).toEqual([CONTENT, "/api/authoring/providers/assets", "/api/authoring/publish/access", "/api/authoring/published-content"]);
    expect(await (await ahead(CONTENT, reading("mutation-token"))).text()).toBe("5");
    expect(await (await ahead(CONTENT, reading("read-all"))).text()).toBe("1");
    expect(await (await ahead("/api/authoring/publish/access")).text()).toBe("3");
    expect(await (await ahead(CONTENT, reading("read-all"))).text()).toBe("6");
    expect(await (await ahead("/api/authoring/pages")).text()).toBe("7");
  });

  it("asks again when the answer was lost on its way", async () => {
    const { asked, answer } = network(new Set([1]));
    const ahead = askAhead(CMS, answer);
    expect(await (await ahead(CONTENT, reading("read-all"))).text()).toBe("5");
    expect(asked.at(-1)).toBe(CONTENT);
  });
});
