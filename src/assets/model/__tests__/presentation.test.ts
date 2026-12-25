// @vitest-environment node
import { describe, expect, it } from "vitest";
import { assetByteLabel, assetDownloadFileName, assetTypeLabel } from "../presentation";

describe("what visitors read about a file", () => {
  it("keeps a name of the greatest length valid with its extension", () => {
    const name = assetDownloadFileName("資".repeat(255), "application/zip");
    expect(Array.from(name)).toHaveLength(255);
    expect(name.endsWith(".zip")).toBe(true);
    expect(assetDownloadFileName(name, "application/zip")).toBe(name);
  });

  it.each([["Release.v2", "application/zip", "Release.v2.zip"], ["photo.jpeg", "image/jpeg", "photo.jpg"], ["bundle.zip", "application/zip", "bundle.zip"], ["bundle", "application/zip", "bundle.zip"], ["old.png", "image/jpeg", "old.jpg"], ["DATA.CSV", "text/csv", "DATA.csv"]])("saves %s (%s) as %s", (name, mime, expected) => {
    expect(assetDownloadFileName(name, mime)).toBe(expected);
  });

  it.each([[0, "0 B"], [1023, "1023 B"], [1024, "1.0 KB"], [10 * 1024, "10 KB"], [1024 ** 2, "1.0 MB"], [10 * 1024 ** 2, "10 MB"]])("reads %i bytes as %s", (bytes, expected) => {
    expect(assetByteLabel(bytes)).toBe(expected);
  });

  it.each([["image/png", "PNG"], ["image/jpeg", "JPEG"], ["image/webp", "WEBP"], ["application/pdf", "PDF"], ["application/zip", "ZIP"], ["text/plain", "TXT"], ["text/csv", "CSV"], ["application/json", "JSON"]])("calls %s %s", (mimeType, expected) => {
    expect(assetTypeLabel(mimeType)).toBe(expected);
  });
});
