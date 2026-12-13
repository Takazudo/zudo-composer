import { createHash, randomUUID } from "node:crypto";

const formats = new Map([
  ["image/png", ["png", ["png"], bytes => bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))]],
  ["image/jpeg", ["jpeg", ["jpg", "jpeg"], bytes => bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))]],
  ["image/gif", ["gif", ["gif"], bytes => ["GIF87a", "GIF89a"].includes(bytes.toString("latin1", 0, 6))]],
  ["image/webp", ["webp", ["webp"], bytes => bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP"]],
]);

// The trusted host supplies a bounded full decoder. No upload capability without it.
export async function prepareImage({ dataBase64, mime, fileName, sha256 }, decode) {
  if (typeof decode !== "function") throw new Error("unsupported");
  if (dataBase64.length > 1398104) throw new Error("too_large");
  const bytes = Buffer.from(dataBase64, "base64");
  if (bytes.length > 1048576) throw new Error("too_large");
  const format = formats.get(mime);
  if (!format || !format[2](bytes) || bytes.toString("base64") !== dataBase64 ||
    !/^[^/\\:\p{C}]+\.[a-z0-9]+$/iu.test(fileName) || fileName.startsWith(".") ||
    !format[1].includes(fileName.split(".").at(-1).toLowerCase()) ||
    createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error("validation");
  const limitInputPixels = 16_777_216;
  const result = await decode(bytes, { limitInputPixels }).catch(() => null);
  if (result?.format !== format[0] || ![result.width, result.height].every(n => Number.isSafeInteger(n) && n > 0) ||
    result.width * result.height > limitInputPixels || result.pages !== 1) throw new Error("validation");
  const staged = { asset: { providerId: "draft", assetId: randomUUID(), versionId: sha256 },
    fileName, mime, sha256, byteLength: bytes.length, kind: "staged", selectable: true, folderId: null };
  return overlay => {
    const images = overlay.images ?? [];
    if (images.length >= 8) throw new Error("too_large");
    return { overlay: { ...overlay, images: [...images, { staged, dataBase64 }] }, staged };
  };
}
