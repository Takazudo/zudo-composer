import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import { createFilesystemAssetStore } from "../../../src/assets/storage/filesystem/store";
import { workspaceDomainRoots } from "../../../src/shared/workspace-scope";
import { defineSite, imageUse, node } from "../../../src/site-project/authoring";
import { serializeSiteProject } from "../../../src/site-project/model/canonical";
import { initializeAuthoringWorkspace } from "../../edit/initialize-workspace";
import { createHostContextReader, loadHostConfig } from "../../host-context.mjs";
import { createModuleEvaluator } from "../../module-evaluator.mjs";
import { resolveAuthoringPackIdentity, resolveAuthoringRendererIdentity } from "../capture";
import { openSiteProjectSource } from "../source-host";

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");

const files = {
  "package.json": JSON.stringify({ name: "workspace-fixture", type: "module", exports: {
    "./components": "./components.mjs", "./renderer": "./renderer.mjs", "./policy": "./policy.mjs",
    "./jsx-runtime": "./jsx-runtime.mjs", "./jsx-dev-runtime": "./jsx-runtime.mjs",
  } }),
  "zudo-composer.config.ts": `export default {
    pack: "workspace-fixture/components", styles: "styles/site.css", nativeEditing: { source: "workspace" },
    hostDocument: { module: "workspace-fixture/renderer", rendererId: "fixture", rendererVersion: "1", jsxImportSource: "workspace-fixture", publicDir: "public" },
    contentValidation: { module: "workspace-fixture/policy", id: "fixture", version: "1" },
  };\n`,
  "components.mjs": `
    import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
    const source = (exportName) => ({ module: "workspace-fixture/components", exportKind: "named", exportName });
    export const Paragraph = (props) => props.text;
    export const List = (props) => props.items;
    export const componentPack = defineComponentPack({ packId: "workspace-fixture", packVersion: "1.0.0", components: [
      defineComponent()(Paragraph, {
        id: "paragraph", schemaVersion: 1, title: "Paragraph", description: "", category: "Text", source: source("Paragraph"),
        defaults: { text: "" }, fields: [{ prop: "text", label: "Text", schema: { type: "string" }, editor: { kind: "text" } }],
      }),
      defineComponent()(List, {
        id: "list", schemaVersion: 1, title: "List", description: "", category: "Layout", source: source("List"),
        defaults: {}, fields: [], slots: [{ id: "items", prop: "items", label: "Items", cardinality: "many", accepts: ["paragraph"] }],
      }),
    ] });\n`,
  "renderer.mjs": "export const renderDocument = () => '<body></body>';\n",
  "policy.mjs": "export const validateContentField = () => [];\n",
  "jsx-runtime.mjs": "export const jsx = () => null;\n",
  "styles/site.css": "body { color: black; }\n",
  "public/robots.txt": "User-agent: *\n",
};

/**
 * A complete source-owned host on disk with its saved workspace: a home page
 * that lists every news Entry through a mapped card, an about page and an image.
 */
export async function createWorkspaceHost() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "workspace-host-")));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  await mkdir(join(root, "node_modules/@zudo-composer"), { recursive: true });
  await symlink(resolve("node_modules/@zudo-composer/component-contract"), join(root, "node_modules/@zudo-composer/component-contract"), "dir");
  const composerConfig = await loadHostConfig(root);
  const pack = (await createModuleEvaluator(root)(join(root, "components.mjs"))).componentPack as TrustedComponentPack;
  const assets = await createFilesystemAssetStore({ assetsStoreRoot: composerConfig.paths.assets });
  const image = await assets.upload({ fileName: "pixel.png", declaredMimeType: "image/png", bytes: PIXEL });

  const site = defineSite({ id: "fixture", name: "Fixture", componentPack: pack });
  const news = site.model({ id: "news", name: "News", kind: "collection", fields: [{ key: "title", kind: "text" }, { key: "photo", kind: "asset-use", use: "image", required: false }] });
  site.entry(news, { id: "first", values: { title: "First", photo: imageUse(image.id, "Pixel") } });
  site.entry(news, { id: "second", values: { title: "Second" } });
  const card = site.page({ id: "card", name: "Card", root: [node("paragraph", { text: "" }, {}, "card-title")] });
  const cards = site.mapping({ id: "cards", name: "Cards", model: news, composition: card, mode: { kind: "collection" }, bindings: [{ field: "title", nodeId: "card-title", prop: "text" }] });
  const home = site.page({ id: "home", name: "Home", root: [node("list", {}, {}, "news-list")] });
  site.attach(cards, { nodeId: "news-list", slotId: "items" });
  const about = site.page({ id: "about", name: "About", root: [node("paragraph", { text: "About us" }, {}, "about-text")] });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page: home, children: [{ id: "about", title: "About", slug: "about", page: about }] } });
  const project = site.toSiteProject();
  await writeFile(join(root, "site-project.json"), serializeSiteProject(project));
  await initializeAuthoringWorkspace({ composerConfig, pack, project, workspaceId: "main" });
  // The first full read of the host pins its sources for this process, so it comes after the last of them is written.
  const readHostContext = createHostContextReader({ workspaceRoot: root });
  const binding = await openSiteProjectSource(await readHostContext());

  return {
    root, composerConfig, assets, binding,
    storeRoots: { ...workspaceDomainRoots(composerConfig.paths, "main"), assets: composerConfig.paths.assets },
    entry: { providerId: "content-filesystem", modelId: "news", recordId: "first" },
    titleField: project.providers.content[0]!.models[0]!.document.fields[0]!.id,
    /** What the authoring server resolves before each source operation. */
    open: async () => {
      const current = await readHostContext();
      return {
        composerConfig, pack: current.pack, policy: binding.policy, approvedFingerprint: binding.approvedFingerprint, recovery: () => binding.recovery(),
        renderer: await resolveAuthoringRendererIdentity({ composerConfig }),
        packIdentity: await resolveAuthoringPackIdentity({ composerConfig, pack: current.pack, packIdentity: current.packIdentity }),
      };
    },
  };
}
