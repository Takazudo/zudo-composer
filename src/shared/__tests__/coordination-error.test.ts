// @vitest-environment node
import { describe, expect, it } from "vitest";
import { AUTHORING_READ_HEADER, retryAuthoringRead } from "../authoring-read-retry";
import { strangeAnswerMessage, transportFailureMessage } from "../coordination-error";

describe("native coordination refusals after leaving a mid-round route", () => {
  it("keeps a read waiting while binds are refused as authoring-busy, then completes once bound", async () => {
    let refusals = 3;
    const ready = async () => { if (refusals-- > 0) throw Object.assign(new Error("settling"), { code: "authoring-busy" }); };
    const response = await retryAuthoringRead("/read", { headers: { [AUTHORING_READ_HEADER]: "1" } }, async () => { await ready(); return new Response("ok"); }, { delayMs: 1 });
    expect(await response.text()).toBe("ok");
    expect(refusals).toBe(-1);
  });
  it("never reports a coordination refusal as a missing dev server", () => {
    expect(transportFailureMessage(Object.assign(new Error("x"), { code: "authoring-busy" }))).toMatch(/^Another tab is still at work/);
    expect(transportFailureMessage(Object.assign(new Error("x"), { code: "stale-browser" }))).toMatch(/server restarted/);
    expect(transportFailureMessage(new TypeError("Failed to fetch"))).toMatch(/does not answer.*still running/);
  });
  it("tells a lost sign-in from an answer nobody can read", () => {
    expect(strangeAnswerMessage(401)).toMatch(/^You are signed out/);
    expect(strangeAnswerMessage(403)).toMatch(/cannot edit here/);
    expect(strangeAnswerMessage(200)).toMatch(/could not be read/);
  });
});
