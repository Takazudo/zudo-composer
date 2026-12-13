import { createHash } from "node:crypto";
import sharp from "sharp";
import { expect, it } from "vitest";
import { prepareImage } from "../stage-image.mjs";

const input = (bytes, format = "png") => ({ fileName: "sample." + format, mime: "image/" + format,
  sha256: createHash("sha256").update(bytes).digest("hex"), dataBase64: bytes.toString("base64") });
async function decode(bytes, options) {
  const image = sharp(bytes, options);
  const { format, width, height, pages = 1 } = await image.metadata();
  await image.raw().toBuffer();
  return { format, width, height, pages };
}
const sample = format => sharp({ create: { width: 4, height: 3, channels: 3, background: "red" } }).toFormat(format).toBuffer();

it.each(["png", "jpeg", "gif", "webp"])("stages decoded %s with a digest pin and private bytes", async format => {
  const args = input(await sample(format), format);
  const prepare = await prepareImage(args, decode);
  const { overlay, staged } = prepare({});
  expect(overlay.images[0].dataBase64).toBe(args.dataBase64);
  expect(staged.asset.versionId).toBe(args.sha256);
  expect(JSON.stringify(staged)).not.toContain(args.dataBase64);
  expect(() => prepare({ images: Array(8) })).toThrow("too_large");
});

it("rejects malformed, misplaced and unverified data before staging", async () => {
  const png = await sample("png");
  const args = input(png);
  for (const bad of [input(png.subarray(0, 15)), input(png, "gif"), input(Buffer.from("<svg/>")),
    { ...args, fileName: "../sample.png" }, { ...args, sha256: "a".repeat(64) }, { ...args, dataBase64: args.dataBase64 + " " }]) {
    await expect(prepareImage(bad, decode)).rejects.toThrow("validation");
  }
  await expect(prepareImage(args)).rejects.toThrow("unsupported");
  await expect(prepareImage(args, async () => ({ format: "png", width: 4097, height: 4096, pages: 1 }))).rejects.toThrow("validation");
});

it("distinguishes the decoded limit even at identical base64 lengths", async () => {
  const png = await sample("png");
  const exact = input(Buffer.concat([png], 1048576));
  const over = input(Buffer.concat([png], 1048577));
  expect(exact.dataBase64.length).toBe(over.dataBase64.length);
  expect((await prepareImage(exact, decode))({}).staged.byteLength).toBe(1048576);
  await expect(prepareImage(over, decode)).rejects.toThrow("too_large");
  await expect(prepareImage(input(Buffer.alloc(1048579)), decode)).rejects.toThrow("too_large");
});
