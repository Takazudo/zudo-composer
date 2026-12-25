import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_ROOT } from "../../plugins/roots.mjs";
import { loadHostContext } from "../../server/host-context.mjs";
import { createComposerComponentProvider } from "../features/composer/component-provider";
import type { SiteProject } from "../site-project/model/types";

/** A demo as its editor gets it: the project, its components and what its config declares about them. */
export async function loadDemoHost(name: "demo-blog" | "demo-landing" | "demo-sample" | "demo-webshop") {
  const host = join(APP_ROOT, "packages", name);
  const { composerConfig: { hostDocument, paths }, pack } = await loadHostContext({ workspaceRoot: host, env: {} });
  const projectPath = join(host, "site-project.json");
  const project = JSON.parse(await readFile(projectPath, "utf8")) as SiteProject;
  const { componentPresentation: components = {}, entryPresentation: entries = {}, listOrder: lists = {}, typeOrder: types = [], pageMetadata = [], site } = hostDocument!;
  return { project, projectPath, pack: createComposerComponentProvider(pack), assetsStoreRoot: paths.assets, presentation: { components, entries, lists, types, pageMetadata, ...(site ? { site } : {}) } };
}
