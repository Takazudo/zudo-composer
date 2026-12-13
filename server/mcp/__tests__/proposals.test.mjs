import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, afterEach } from "vitest";
import { proposals } from "../proposals.mjs";

const binding = { principal: "editor", workspaceId: "studio", grantId: "local", permissionRevision: "one" };
const opening = { operationKey: "open1", baseRevision: "r1", title: "Copy" };
const open = store => store.stage("composer_draft_open", opening, "r1", () => ({ overlay: [] }));
const patch = (store, input, revision = "r1") => store.stage("composer_draft_patch", input, revision,
  overlay => ({ overlay: [...overlay, ...input.changes] }));
const stores = new Set();
let directory;
let now = 0;
function connect(overrides = {}, authorize = () => true) {
  directory ??= mkdtempSync(join(tmpdir(), "proposal-"));
  const store = proposals(directory, { ...binding, ...overrides }, authorize, () => now);
  stores.add(store);
  return store;
}
afterEach(() => {
  for (const store of stores) store.close();
  stores.clear();
  rmSync(directory, { recursive: true });
  directory = undefined;
  now = 0;
});

it("recovers lost replies after restart and refuses conflicting writers", () => {
  const first = connect();
  const { draftId } = open(first);
  const input = { draftId, operationKey: "p1", expectedGeneration: 0, changes: ["private copy"] };
  const receipt = patch(first, input);
  first.close();
  stores.delete(first);
  const next = connect();
  expect(next.receipt("p1")).toEqual(receipt);
  expect(JSON.stringify(receipt)).not.toContain("private copy");
  expect(patch(next, { changes: input.changes, ...input }, "r2")).toEqual(receipt);
  expect(() => patch(next, { ...input, changes: [] })).toThrow("key_reused");
  expect(() => patch(connect(), { ...input, operationKey: "p2" })).toThrow("conflict");
  expect(() => patch(next, { ...input, operationKey: "p3", expectedGeneration: 1 }, "r2")).toThrow("stale_source");
  expect(next.get(draftId)).toMatchObject({ generation: 1, overlay: ["private copy"] });
});

it("rolls back staged data and receipt together on revocation before commit", () => {
  const reader = connect();
  let calls = 0;
  expect(() => open(connect({}, () => ++calls === 1))).toThrow("access_denied");
  expect(reader.receipt("open1")).toEqual({ status: "unknown" });
  const { draftId } = open(reader);
  expect(() => connect({}, () => false).get(draftId)).toThrow("access_denied");
  expect(() => connect({ permissionRevision: "two" }).receipt("open1")).toThrow("access_denied");
  for (const key of ["principal", "workspaceId", "grantId"]) {
    const other = connect({ [key]: "other" });
    expect(() => other.get(draftId)).toThrow("not_found");
    expect(other.receipt("open1")).toEqual({ status: "unknown" });
  }
});

it("retains the key beyond draft expiry without returning content", () => {
  const store = connect();
  const receipt = open(store);
  now = receipt.expires;
  expect(() => store.get(receipt.draftId)).toThrow("expired");
  expect(open(store)).toEqual(receipt);
  now *= 7;
  expect(store.receipt("open1")).toEqual({ status: "unknown" });
});

it("leaves the previous generation intact after validation and late receipt failures", () => {
  const store = connect();
  const { draftId } = open(store);
  const input = { draftId, operationKey: "key", expectedGeneration: 0 };
  expect(() => store.stage("publish", input, "r1", () => ({ overlay: [] }))).toThrow("unsupported");
  expect(() => store.stage("composer_draft_patch", input, "r1", () => null)).toThrow("validation");
  expect(() => store.stage("composer_draft_patch", input, "r1", () =>
    ({ overlay: ["new"], created: ["a".repeat(65536)] }))).toThrow("too_large");
  expect(store.get(draftId)).toMatchObject({ generation: 0, overlay: [] });
  expect(store.receipt("key")).toEqual({ status: "unknown" });
});
