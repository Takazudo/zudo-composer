// @vitest-environment node
import { describe, expect, it } from "vitest";
import { trustedLoopbackRequest } from "../loopback-request";

describe("loopback operator requests", () => {
  it.each(["127.0.0.1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::1", "0:0:0:0:0:0:0:1"])("accepts canonical loopback operator peer %s", (peer) => {
    expect(trustedLoopbackRequest({ socket: { remoteAddress: peer, localPort: 5173 }, headers: { host: "[::1]:5173", origin: "http://[::1]:5173" } } as never, false)).toBe(true);
  });
  it("rejects a remote peer, forwarded authority and a non-operator origin", () => {
    const request = (remoteAddress: string, headers: Record<string, string>) => ({ socket: { remoteAddress, localPort: 5173 }, headers: { host: "localhost:5173", origin: "http://localhost:5173", ...headers } }) as never;
    expect(trustedLoopbackRequest(request("127.0.0.1", {}), false)).toBe(true);
    expect(trustedLoopbackRequest(request("192.0.2.4", {}), false)).toBe(false);
    expect(trustedLoopbackRequest(request("127.0.0.1", { "x-forwarded-host": "localhost:5173" }), false)).toBe(false);
    expect(trustedLoopbackRequest(request("127.0.0.1", { host: "attacker.example:5173", origin: "http://attacker.example:5173" }), false)).toBe(false);
  });
});
