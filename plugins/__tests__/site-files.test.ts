// @vitest-environment node
import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listSiteFiles } from "../site-files.mjs";

describe("listSiteFiles", () => {
  it("lists committed images and PDFs, skipping uploads, scripts, dot entries and links", async () => {
    const root = await mkdtemp(join(tmpdir(), "site-files-"));
    await mkdir(join(root, "assets/illustrations"), { recursive: true });
    await mkdir(join(root, "uploaded-assets"));
    await mkdir(join(root, ".hidden"));
    await writeFile(join(root, "assets/portrait.jpg"), "jpg");
    await writeFile(join(root, "assets/illustrations/scene one.png"), "png");
    await writeFile(join(root, "guide.pdf"), "pdf");
    await writeFile(join(root, "assets/site.css"), "css");
    await writeFile(join(root, "assets/LICENSE.txt"), "txt");
    await writeFile(join(root, "uploaded-assets/upload.png"), "png");
    await writeFile(join(root, ".hidden/secret.png"), "png");
    await symlink(join(root, "guide.pdf"), join(root, "linked.pdf"));
    const result = await listSiteFiles({ publicDir: root, excludeDirs: [join(root, "uploaded-assets")] });
    expect(result.truncated).toBe(false);
    expect(result.files.map(({ path, url, mimeType, byteLength }) => ({ path, url, mimeType, byteLength }))).toEqual([
      { path: "assets/illustrations/scene one.png", url: "/assets/illustrations/scene%20one.png", mimeType: "image/png", byteLength: 3 },
      { path: "assets/portrait.jpg", url: "/assets/portrait.jpg", mimeType: "image/jpeg", byteLength: 3 },
      { path: "guide.pdf", url: "/guide.pdf", mimeType: "application/pdf", byteLength: 3 },
    ]);
  });

  it("returns nothing without a public directory", async () => {
    expect(await listSiteFiles({ publicDir: undefined })).toEqual({ files: [], truncated: false });
    expect(await listSiteFiles({ publicDir: join(tmpdir(), "missing-site-files-dir") })).toEqual({ files: [], truncated: false });
  });
});
