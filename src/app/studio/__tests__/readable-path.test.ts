import { expect, it } from "vitest";
import { readablePath } from "../readable-path";

it("shows an address the way people write it", () => {
  expect(readablePath("/authors/s%C3%B8n")).toBe("/authors/søn");
  expect(readablePath("/%E3%83%8E%E3%83%BC%E3%83%88/a%2Fb")).toBe("/ノート/a%2Fb");
  expect(readablePath("/100%")).toBe("/100%");
});
