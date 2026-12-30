import { normalizePath, type InlineConfig, type Plugin } from "vite";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { adminPagesPlugin } from "../../plugins/admin-pages.mjs";
import tailwindPlugin from "../../plugins/tailwind-plugin.mjs";
import componentPackPlugin from "../../plugins/component-pack-plugin.mjs";
import { loadComponentPack } from "../../plugins/component-pack.mjs";
import hostStylesPlugin from "../../plugins/host-styles-plugin.mjs";
import entryGraphPlugin, { COMPOSER_PREVIEW_ENTRY_MODULE, SITE_PREVIEW_ENTRY_MODULE } from "../../plugins/entry-graph-plugin.mjs";
import { APP_HTML_PATH, rewriteAppEntry } from "../../plugins/composer-app-html.mjs";
import { resolveFsAllow, resolvePublicDir, resolveWorkspaceRoot } from "../../plugins/roots.mjs";
import { listSiteFiles } from "../../plugins/site-files.mjs";
import { resolveComposerModules, zudoReactOxc } from "../../plugins/module-resolution.mjs";
import zudoReactIdentityPlugin from "../../plugins/zudo-react-identity-plugin.mjs";
import { loadHostConfig } from "../host-context.mjs";
import { createModuleEvaluator } from "../module-evaluator.mjs";
import { validateSiteProject } from "../../src/site-project/model/validation";
import { sourceCreationLimits } from "../authoring-workspace/source-limits";
import { validateHostComponentPresentation } from "../config/host-document";
import { pageMetadataProblems } from "../../src/site-project/page-head";

export const HOSTED_EDITOR_ENTRY = "src/hosted-authoring/app/main.tsx";
const VIRTUAL_MODULES = ["virtual:demo-editor-project", "virtual:hosted-authoring-app", "virtual:composer-file-provider-config", "virtual:composer-domain-providers", "virtual:release-config", "virtual:site-project-source"];
const SAFE_PATH = /^\/[A-Za-z0-9._~/-]*$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export interface HostedEditorBuildOptions {
  /** The host whose pack, styles and host document the editor is built with. */
  hostDir: string;
  /** The SiteProject JSON the editor opens; default `<host>/site-project.json`. */
  projectPath?: string;
  /** The hosted authoring server's base path, for example `/projects/pinsel/api/authoring`. */
  authoringBase: string;
  /** The server's `providers.workspaceId`. */
  workspaceId: string;
  /** Default `<host>/dist-hosted-editor`. */
  outDir?: string;
  /** Names where Content is saved, for example "Pinsel CMS". */
  label?: string;
  /**
   * The site's own public files, listed read-only in Assets beside the uploads; default `hostDocument.publicDir`, else
   * the directory holding `publicAssetsDir`. Only the list is built in: the host serves these files at their URLs.
   */
  siteFilesDir?: string;
  /** The host's pages for the signed-in person (their team, sign-out), shown in the editor's account menu. */
  accountLinks?: readonly { label: string; href: string; method?: "get" | "post" }[];
}

/** The host owns module resolution, styles and the project; the tool owns the HTML shell. Content is saved to the hosted workspace. */
export async function resolveHostedEditorConfig(options: HostedEditorBuildOptions): Promise<InlineConfig> {
  if (!options.hostDir) throw new Error("Hosted editor builds require an explicit host directory.");
  if (!SAFE_PATH.test(options.authoringBase)) throw new Error("The authoring base must be an absolute URL path such as /projects/pinsel/api/authoring.");
  if (!SAFE_ID.test(options.workspaceId)) throw new Error("The workspace id must be a short safe identifier.");
  const hostRoot = resolveWorkspaceRoot(options.hostDir);
  // Build only the host's committed configuration: local overrides must not redirect its stylesheet elsewhere.
  const { paths, settings, configPath, hostDocument, adminPages } = await loadHostConfig(hostRoot, {});
  for (const page of adminPages) {
    const paths = [options.authoringBase, ...(options.accountLinks ?? []).map(link => link.href)];
    if (paths.some(path => (path + "/").startsWith(page.prefix + "/") || (page.prefix + "/").startsWith(path.replace(/\/+$/, "") + "/"))) {
      throw new Error("adminPages overlaps a hosted server or account path.");
    }
  }
  const componentPack = componentPackPlugin({ workspaceRoot: hostRoot, pack: settings.pack });
  const { pack } = await loadComponentPack(hostRoot, settings.pack, createModuleEvaluator(hostRoot));
  const projectPath = resolve(hostRoot, options.projectPath ?? "site-project.json");
  const validated = validateSiteProject(JSON.parse(await readFile(projectPath, "utf8")), { componentPack: pack.manifest });
  if (!validated.ok) throw new Error(`Hosted editor project ${projectPath} is incompatible with ${settings.pack}:\n${validated.diagnostics.map((diagnostic) => `${diagnostic.path}: ${diagnostic.message}`).join("\n")}`);
  const project = validated.project;
  const { componentPresentation: components, entryPresentation: entries, listOrder: lists, typeOrder: types, pageMetadata, site } = hostDocument ?? {};
  validateHostComponentPresentation(components, pack.manifest);
  const problems = pageMetadataProblems(project, pageMetadata);
  if (problems.length) throw new Error(`hostDocument.pageMetadata does not fit ${projectPath}: ${problems.join(" ")}`);
  // The same read-only structure and Content-only editing as the local source-host editor.
  const domainProviderConfig = { sourceOwned: true, createLimits: sourceCreationLimits(project, pageMetadata), presentation: { components, entries, lists, types }, pageMetadata, site, domains: {} };
  const siteFilesDir = options.siteFilesDir !== undefined ? resolve(hostRoot, options.siteFilesDir)
    : hostDocument?.publicDir !== undefined ? resolve(hostRoot, hostDocument.publicDir) : resolvePublicDir(hostRoot, paths.publicAssets);
  const siteFiles = await listSiteFiles({ publicDir: siteFilesDir, excludeDirs: [paths.publicAssets] });
  for (const link of options.accountLinks ?? []) {
    if (!link.label.trim() || link.label.length > 80) throw new Error("An account link needs a label of at most 80 characters.");
    if (!SAFE_PATH.test(link.href) || link.href.startsWith("//")) throw new Error(`Account link ${link.label} must point at a path of this origin, such as /team.`);
    if (link.method !== undefined && link.method !== "get" && link.method !== "post") throw new Error(`Account link ${link.label} has an unknown method.`);
  }
  const hostedAuthoring = { authoringBase: options.authoringBase.replace(/\/+$/, ""), workspaceId: options.workspaceId, label: options.label ?? "CMS workspace", hostPages: hostDocument !== undefined, siteFiles, accountLinks: options.accountLinks ?? [] };
  const outDir = resolve(hostRoot, options.outDir ?? "dist-hosted-editor");
  const htmlEntryId = normalizePath(resolve(hostRoot, "index.html"));

  const hosted: Plugin = {
    name: "explicit-hosted-editor",
    enforce: "pre",
    configResolved(resolved) {
      // A leaked development NODE_ENV ships dev-mode JSX; isProduction derives from NODE_ENV only.
      if (resolved.command === "build" && !resolved.isProduction) throw new Error(`Hosted editor build for ${hostRoot} requires NODE_ENV=production; isProduction was false.`);
    },
    transformIndexHtml: { order: "pre", handler: (html) => rewriteAppEntry(html, HOSTED_EDITOR_ENTRY).replace(/\s*<!--[\s\S]*?-->/g, "") },
    resolveId(id, _importer, { isEntry }) {
      if (isEntry && normalizePath(id) === normalizePath(APP_HTML_PATH)) return htmlEntryId;
      if (VIRTUAL_MODULES.includes(id)) return `\0${id}`;
    },
    load(id) {
      if (normalizePath(id) === htmlEntryId) return readFile(APP_HTML_PATH, "utf8");
      if (id === "\0virtual:demo-editor-project") return `export const project = ${JSON.stringify(project)};`;
      if (id === "\0virtual:hosted-authoring-app") return `export const hostedAuthoring = ${JSON.stringify(hostedAuthoring)};`;
      if (id === "\0virtual:composer-file-provider-config") return "export const fileProviderConfig = undefined;";
      if (id === "\0virtual:composer-domain-providers") return `export const domainProviderConfig = ${JSON.stringify(domainProviderConfig)};`;
      if (id === "\0virtual:release-config") return "export default null;";
      if (id === "\0virtual:site-project-source") return 'export const siteProject = null; export const siteProjectRevision = null; export const deliverySource = {status:"no-active",message:"The CMS editor shows the saved workspace; the live site is published separately."}; export default siteProject;';
    },
  };

  return {
    configFile: false,
    root: hostRoot,
    base: "/",
    publicDir: false,
    resolve: resolveComposerModules(),
    oxc: zudoReactOxc(),
    server: { fs: { allow: [...resolveFsAllow(hostRoot), componentPack.identity.packageRoot] } },
    build: { outDir, emptyOutDir: true, rollupOptions: { input: APP_HTML_PATH, output: { keepNames: true } } },
    plugins: [
      hosted,
      ...(adminPages.length ? [adminPagesPlugin(hostRoot, adminPages, { authoringBase: hostedAuthoring.authoringBase })] : []),
      zudoReactIdentityPlugin(),
      componentPack,
      hostStylesPlugin({ stylesPath: paths.styles, styles: settings.styles, configPath }),
      tailwindPlugin(),
      entryGraphPlugin({ startModules: [COMPOSER_PREVIEW_ENTRY_MODULE, SITE_PREVIEW_ENTRY_MODULE] }),
    ],
  };
}
