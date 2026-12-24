// @vitest-environment node
import { describe, expect, it } from "vitest";
import { requireDemosLaneContext } from "../../tests/browser-demos/isolated-context";

const environment = { DEMOS_LANE_NAME: "webshop", DEMOS_LANE_ROUTES: JSON.stringify(["/", "/products"]) };

describe("demos lane context", () => {
  it("accepts the runner's demo name and verified routes", () => {
    expect(requireDemosLaneContext(environment)).toEqual({ name: "webshop", routes: ["/", "/products"] });
  });

  it("refuses a direct launch without a known demo or routes", () => {
    expect(() => requireDemosLaneContext({})).toThrow();
    expect(() => requireDemosLaneContext({ ...environment, DEMOS_LANE_NAME: "other" })).toThrow();
    expect(() => requireDemosLaneContext({ ...environment, DEMOS_LANE_ROUTES: "[]" })).toThrow();
    expect(() => requireDemosLaneContext({ ...environment, DEMOS_LANE_ROUTES: JSON.stringify(["products"]) })).toThrow();
    expect(() => requireDemosLaneContext({ ...environment, DEMOS_LANE_ROUTES: "not json" })).toThrow();
  });
});
