import { expect, it } from "vitest";
import { renderToString } from "@takazudo/zfb/zudo-react/server";

it("throws on a Preact prop spelling instead of emitting it", () => {
  const props = { className: "x" } as unknown as Record<string, never>;
  expect(() => renderToString(<div {...props} />)).toThrow(/ZR_PROP_DIALECT|class/);
});
