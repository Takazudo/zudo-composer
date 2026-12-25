// @vitest-environment node
import { describe, expect, it } from "vitest";
import { FILE_LIMIT, FILE_TYPES, fileTypeLabel, formatBytes, formatPixelSize, IMAGE_TYPES, isAssetImage } from "../assets-format";

describe("how the editor describes a file", () => {
  it.each([[0, "0 B"], [1023, "1023 B"], [1024, "1 KB"], [39_880, "39 KB"], [1024 ** 2, "1.0 MB"], [1_893_119, "1.8 MB"], [25 * 1024 ** 2, "25.0 MB"]])("reads %i bytes as %s", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });

  it.each([["image/png", "", "PNG"], ["image/jpeg", "photo.jpeg", "JPG"], ["image/webp", "", "WEBP"], ["application/pdf", "", "PDF"], ["image/svg+xml", "logo.svg", "SVG"], ["image/avif", "photo", "AVIF"]])("calls %s %s a %s", (mimeType, name, expected) => {
    expect(fileTypeLabel(mimeType, name)).toBe(expected);
  });

  it("knows what has a picture to show", () => {
    expect(isAssetImage({ mimeType: "image/gif" })).toBe(true);
    expect(isAssetImage({ mimeType: "application/pdf" })).toBe(false);
    expect(formatPixelSize({ width: 1600, height: 1000 })).toBe("1600 × 1000");
  });

  it("names what the library takes", () => {
    expect(FILE_TYPES).toBe("PNG, JPEG, GIF, WebP, PDF, ZIP, TXT, CSV or JSON");
    expect(IMAGE_TYPES).toBe("PNG, JPEG, GIF or WebP");
    expect(FILE_LIMIT).toBe("25 MB");
  });
});
