import { describe, expect, it } from "vitest";
import { sourceRecoveryBlocked } from "../recovery";

const storage = (): Storage => {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
    clear: () => data.clear(),
  };
};
const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const origin = "http://localhost:4000";

/** An edit as the page editor before the redesign kept it until the server had answered. */
function unfinishedEdit(workspaceId = "pinsel") {
  const place = { workspaceId, revision: "a".repeat(64), pathname: "/lessons/" };
  return {
    key: `zudo-host-document-recovery-v1:${id("1")}:${id("3")}`,
    value: JSON.stringify({
      version: 1, origin, actorId: id("1"), sessionId: id("2"),
      identity: { ...place, packId: "pinsel", packVersion: "1", rendererId: "zfb", rendererVersion: "1", rendererDigest: "b".repeat(64) },
      request: { ...place, operationId: id("3"), target: { renderedNodeId: "title", providerId: "files", recordId: "home", nodeId: "title" }, change: { kind: "field", prop: "text", value: "New title" } },
    }),
  };
}

describe("an edit an earlier editor did not finish saving", () => {
  it("pauses editing of its project and leaves the edit as it is", () => {
    const local = storage();
    const blocked = (workspaceId?: string) => sourceRecoveryBlocked(() => local, origin, workspaceId);
    expect(blocked("pinsel")).toBe(false);
    const { key, value } = unfinishedEdit();
    local.setItem(key, value);
    expect(blocked("pinsel")).toBe(true);
    expect(blocked()).toBe(true);
    expect(blocked("other")).toBe(false);
    expect(local.length).toBe(1);
    expect(local.getItem(key)).toBe(value);
  });

  it("does not mind a receipt of a finished save", () => {
    const local = storage();
    local.setItem(`${unfinishedEdit().key}:receipt`, "{}");
    expect(sourceRecoveryBlocked(() => local, origin, "pinsel")).toBe(false);
  });

  it("pauses editing when it cannot tell what is kept", () => {
    const damaged = storage();
    damaged.setItem("zudo-host-document-recovery-v1:damaged", "{");
    expect(sourceRecoveryBlocked(() => damaged, origin, "pinsel")).toBe(true);
    const elsewhere = storage();
    elsewhere.setItem(unfinishedEdit().key, unfinishedEdit().value);
    expect(sourceRecoveryBlocked(() => elsewhere, "http://localhost:5000", "pinsel")).toBe(true);
    expect(sourceRecoveryBlocked(() => { throw new Error("denied"); }, origin)).toBe(true);
    const contradicting = storage(), { key, value } = unfinishedEdit();
    contradicting.setItem(key, value.replace(/("request":\{"workspaceId":)"pinsel"/, '$1"other"'));
    expect(contradicting.getItem(key)).not.toBe(value);
    expect(sourceRecoveryBlocked(() => contradicting, origin, "a-third")).toBe(true);
  });
});
