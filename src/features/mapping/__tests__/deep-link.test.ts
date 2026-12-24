// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mappingDeepLinkHref, parseMappingDeepLink } from "../deep-link";

describe("Mapping provider-qualified deep links", () => {
  it("parses the canonical link and leaves ordinary Mapping routes alone", () => {
    expect(parseMappingDeepLink("https://example.test/mapping")).toEqual({ status: "none" });
    expect(parseMappingDeepLink(mappingDeepLinkHref({ providerId: "mapping-filesystem", mappingId: "mapping-1" }))).toEqual({ status: "requested", request: { providerId: "mapping-filesystem", mappingId: "mapping-1" } });
    expect(parseMappingDeepLink("/mapping?provider=mapping-filesystem")).toMatchObject({ status: "invalid" });
    expect(parseMappingDeepLink("/mapping?mapping=../mapping-1&provider=mapping-filesystem")).toMatchObject({ status: "invalid" });
    expect(parseMappingDeepLink("/composer?provider=mapping-filesystem&mapping=mapping-1")).toEqual({ status: "none" });
  });
});
