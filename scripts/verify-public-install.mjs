// @ts-check
// A bounded Node/type proof. No browser, dev server or application build: the
// consumer lives outside the repository and imports installed public subpaths.
// Release portability additionally exercises the private production reader.
import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { hostTypescriptRange } from "../server/creator/project.mjs";
import { verifyReleasePortability } from "./verify-release-portability.mjs";
import { UI_PACK } from "./ui-pack-identity.mjs";

const execFile = promisify(execFileCallback);
const root = resolve(import.meta.dirname, "..");
const temporary = await realpath(await mkdtemp(join(tmpdir(), "zudo-composer-public-install-")));
const host = join(temporary, "host");
const packs = join(temporary, "packs");
const toolPackage = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const fromRepository = relative(root, temporary);
assert.ok(fromRepository === ".." || fromRepository.startsWith(`..${sep}`) || isAbsolute(fromRepository), "The install proof must run outside the repository");

/** @param {string[]} args @param {string} cwd */
async function pnpm(args, cwd) {
  try {
    return await execFile("pnpm", [...args], { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    if (error && typeof error === "object" && "stdout" in error) console.error(error.stdout);
    if (error && typeof error === "object" && "stderr" in error) console.error(error.stderr);
    throw error;
  }
}

try {
  await mkdir(host);
  await mkdir(join(host, "components"));
  await mkdir(packs);
  /** @type {Record<string, string>} */
  const tarballs = {};
  for (const [name, cwd] of [["zudo-composer", root], ["@zudo-composer/component-contract", join(root, "packages/component-contract")]]) {
    const before = new Set(await readdir(packs));
    await pnpm(["pack", "--pack-destination", packs], cwd);
    const added = (await readdir(packs)).filter((path) => path.endsWith(".tgz") && !before.has(path));
    assert.equal(added.length, 1, `Expected one tarball for ${name}`);
    tarballs[name] = `file:${join(packs, added[0])}`;
  }
  await writeFile(join(host, "package.json"), JSON.stringify({
    name: "public-entry-host", private: true, version: "0.0.0", type: "module", packageManager: toolPackage.packageManager,
    exports: { "./components": "./components/pack.mjs", "./renderer": "./renderer.mjs" },
    dependencies: { ...tarballs, "@takazudo/zfb": toolPackage.peerDependencies["@takazudo/zfb"] },
    // Public plugin/server type identity is compared with the host's Vite import.
    devDependencies: { typescript: hostTypescriptRange(toolPackage), "@types/node": toolPackage.devDependencies["@types/node"], vite: toolPackage.dependencies.vite },
  }, null, 2));
  // The release proof below compares the pack's source graph, dependency
  // versions included, across checkout and packed runtimes; hold Tailwind (reached
  // through the host stylesheet) at the checkout's installed version.
  const { version: tailwindVersion } = JSON.parse(await readFile(join(root, "node_modules/tailwindcss/package.json"), "utf8"));
  await writeFile(join(host, "pnpm-workspace.yaml"), `packages: []\nstrictPeerDependencies: true\noverrides:\n  zudo-composer: '${tarballs["zudo-composer"]}'\n  '@zudo-composer/component-contract': '${tarballs["@zudo-composer/component-contract"]}'\n  tailwindcss: '${tailwindVersion}'\n`);
  await writeFile(join(host, "zudo-composer.config.ts"), 'import { defineComposerConfig } from "zudo-composer/config";\nexport default defineComposerConfig({ pack: "public-entry-host/components", hostDocument: { module: "public-entry-host/renderer", rendererId: "public-proof", rendererVersion: "1" } });\n');
  await writeFile(join(host, "renderer.mjs"), `import { resolvePageMetadata } from "zudo-composer/metadata";
export async function renderDocument({ project, targets, purpose, assetPins }) {
  const entry = project.providers.content[0].entries[0];
  if (entry.values["copy-cover"]) {
    const renderImage = field => {
      const { asset, alt } = entry.values[field];
      const pin = assetPins.find(item => item.providerId === asset.providerId && item.assetId === asset.assetId && item.versionId === asset.versionId);
      if (!pin) throw new Error("Missing synthetic image");
      return '<img src="' + pin.url + '" alt="' + alt.replaceAll("&", "&amp;").replaceAll('"', "&quot;") + '">';
    };
    return "<html><head><title>Studio</title></head><body>" + renderImage("copy-cover") + renderImage("copy-second") + "</body></html>";
  }
  const named = JSON.stringify(project.providers);
  if (!assetPins.some(pin => pin.url === targets[0].props.src) || !assetPins.every(pin => named.includes(pin.assetId) &&
      Object.keys(pin).sort().join(",") === "assetId,byteLength,checksum,mimeType,providerId,url,versionId"))
    throw new Error("Expected only the pins of referenced files, the rendered download among them.");
  const copy = project.providers.content[0];
  const fieldId = copy.models[0].document.fields.find(field => field.key === "label").id;
  const metadata = resolvePageMetadata({ title: { fieldId, suffix: " | Studio" }, social: {} },
    copy.entries[0], { origin: "https://studio.example", images: [], defaultImage: { sourcePath: copy.entries[0].values[fieldId] === "Private comparison" ? "/media/studio.png" : "/uploaded-assets/sha256-6c01a4fbe113abf686b9a0e0c571612183867566689c64956a647b494a14ea89.png" } });
  const banner = targets[0].props;
  const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(String.fromCharCode(34), "&quot;");
  const mark = purpose === "preview" ? ' data-composer-target="' + escape(targets[0].renderedNodeId) + '"' : "";
  return '<html><head>' + metadata.tags.join("") + '</head><body><h1' + mark + '>' + escape(banner.headline) + '</h1><a href="' + escape(banner.src) + '">Download</a></body></html>';
}
`);
  await writeFile(join(host, "components/pack.mjs"), `import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
export function Banner() { return null; }
export const componentPack = defineComponentPack({ packId: "public-entry-host", packVersion: "1.0.0", components: [defineComponent()(Banner, {
  id: "proof.banner", schemaVersion: 1, title: "Banner", category: "Proof", description: "Installed entry proof",
  source: { module: "public-entry-host/components", exportKind: "named", exportName: "Banner" },
  defaults: { headline: "Banner", src: "" }, fields: [{ prop: "src", label: "Download", schema: { type: "string" }, editor: { kind: "text" } }, { prop: "headline", label: "Headline", schema: { type: "string" }, editor: { kind: "text" } }],
})] });\n`);
  // The configured (default) `styles` file every host must own; its Tailwind
  // imports resolve from the installed tool, as in a real isolated host.
  await mkdir(join(host, "styles"));
  await copyFile(join(root, "templates/host/styles/base.css"), join(host, "styles/base.css"));
  for (const file of ["probe.mjs", "types.mts", "managed-image.mjs"]) await copyFile(join(root, "scripts/fixtures/public-install", file), join(host, file));
  await copyFile(join(root, "type-tests/site-project.ts"), join(host, "site-project.ts"));
  await pnpm(["install"], host);
  await pnpm(["install", "--frozen-lockfile"], host);
  const lock = await readFile(join(host, "pnpm-lock.yaml"), "utf8");
  assert.ok(!lock.includes(UI_PACK.packageName), "An installed host must not receive the repository's demo provider");
  const probe = await execFile(process.execPath, [join(host, "probe.mjs"), ...(process.argv.includes("--source-browser") ? [join(root, "scripts/source-save-browser.mjs"), join(root, "scripts/synthetic-review-browser.mjs")] : [])], { cwd: host, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  console.log(probe.stdout.trim());
  const managed = await execFile(process.execPath, [join(host, "managed-image.mjs"), ...(process.argv.includes("--source-browser") ? ["--browser", join(root, "scripts/synthetic-review-browser.mjs"), join(root, "scripts/source-image-browser.mjs")] : [])], { cwd: host, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  console.log(managed.stdout.trim());
  await pnpm(["exec", "tsc", "--ignoreConfig", "--noEmit", "--strict", "--verbatimModuleSyntax", "--module", "ESNext", "--moduleResolution", "Bundler", "--target", "ES2023", "types.mts", "site-project.ts"], host);
  // Exercise the same public root/config/Vite/authoring/site-build contracts
  // and SiteProject demo under both consumer resolution modes.
  await pnpm(["exec", "tsc", "--ignoreConfig", "--noEmit", "--strict", "--verbatimModuleSyntax", "--types", "node", "--module", "NodeNext", "--moduleResolution", "NodeNext", "--target", "ES2023", "types.mts", "site-project.ts"], host);
  console.log("Packed public declarations passed: strict Bundler and NodeNext consumers and SiteProject demo, with no repository aliases.");
  await verifyReleasePortability({ checkoutRoot: root, hostRoot: host });
} finally {
  await rm(temporary, { recursive: true, force: true });
}
