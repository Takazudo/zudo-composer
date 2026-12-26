// @vitest-environment node
import { describe, expect, it } from "vitest";
import { StrangeAnswerError, strangeAnswerMessage, transportFailureMessage } from "../server-answer";

describe("what a person reads when the server gives no usable answer", () => {
  it("tells a server that does not answer from one that answered strangely", () => {
    expect(transportFailureMessage(new TypeError("Failed to fetch"))).toMatch(/does not answer.*still running/);
    expect(transportFailureMessage(new StrangeAnswerError(401))).toMatch(/^You are signed out/);
  });
  it("tells a lost sign-in from an answer nobody can read", () => {
    expect(strangeAnswerMessage(401)).toMatch(/^You are signed out/);
    expect(strangeAnswerMessage(403)).toMatch(/cannot edit here/);
    expect(strangeAnswerMessage(200)).toMatch(/could not be read/);
  });
});
