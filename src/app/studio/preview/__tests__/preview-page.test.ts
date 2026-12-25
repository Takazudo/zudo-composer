import { describe, expect, it } from "vitest";
import { fitPreview } from "../preview-page";

describe("preview size", () => {
  it("shrinks a desktop page beside the lists instead of narrowing it", () => {
    expect(fitPreview({ width: 576, height: 600 }, "desktop", false)).toEqual({ target: 1152, scale: .5, width: 576, height: 600 });
    expect(fitPreview({ width: 1300, height: 600 }, "desktop", false)).toMatchObject({ target: 1300, scale: 1 });
  });

  it("gives a full-window page the window's own width", () => {
    expect(fitPreview({ width: 390, height: 700 }, "desktop", true)).toMatchObject({ target: 390, scale: 1 });
  });

  it("draws a phone and a tablet at their own width where they fit", () => {
    expect(fitPreview({ width: 624, height: 600 }, "phone", false)).toEqual({ target: 390, scale: 1, width: 390, height: 600 });
    expect(fitPreview({ width: 410, height: 600 }, "tablet", false)).toMatchObject({ target: 820, scale: .5, width: 410 });
  });

  it("waits for a measured stage", () => {
    expect(fitPreview({ width: 0, height: 0 }, "desktop", false)).toMatchObject({ scale: 1, height: 0 });
  });
});
