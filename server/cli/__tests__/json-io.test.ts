import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { readExactlyOneJson } from "../json-io";

function notices() {
  const written: string[] = [];
  return { written, stream: { write: (text: string) => written.push(text) > 0 } as unknown as NodeJS.WritableStream };
}

describe("readExactlyOneJson", () => {
  it("says that it is waiting when standard input is a terminal", async () => {
    const terminal = Object.assign(Readable.from(['{"verb":', '"inspect"}']), { isTTY: true });
    const { written, stream } = notices();
    await expect(readExactlyOneJson(terminal, stream)).resolves.toEqual({ verb: "inspect" });
    expect(written).toEqual([expect.stringMatching(/^\[zudo-composer\] Waiting for one JSON request on standard input\..*Ctrl-D.*\n$/u)]);
  });

  it("stays silent for a pipe or a file", async () => {
    const { written, stream } = notices();
    await expect(readExactlyOneJson(Readable.from(["[1]"]), stream)).resolves.toEqual([1]);
    await expect(readExactlyOneJson(Readable.from([" \n"]), stream)).rejects.toThrow("Request stdin is blank.");
    expect(written).toEqual([]);
  });
});
