import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DEMO_EDITOR_HOSTS, resolveDemoEditorHost } from "../../scripts/demo-editor-hosts.mjs";

interface EditorSeed {
  hostId: string;
  project: SiteProject;
  componentPack: { components: Array<{ id: string }> };
}

interface ContentField { id: string; label?: string; kind: string }

interface SiteProject {
  id: string;
  name: string;
  activeSitemap?: { providerId: string; recordId: string };
  providers: {
    content: Array<{
      id: string;
      models: Array<{ id: string; document: { kind: string; fields: ContentField[] } }>;
      entries: Array<{ id: string; modelId: string; values: Record<string, unknown> }>;
    }>;
    mappings: Array<{ id: string; records: Array<{ id: string; document: { contentModel: { providerId: string; recordId: string } } }> }>;
    sitemaps: Array<{ id: string; records: Array<{ id: string; document: { root: SitemapPage[] } }> }>;
  };
}

interface SitemapPage {
  title: string;
  source?: { kind?: string; ref?: { providerId?: string; recordId?: string } };
  children?: SitemapPage[];
}

export interface EditorManifest {
  hostId: string;
  projectId: string;
  routes: string[];
  assets: Record<string, { byteLength: number; mimeType: string; sha256: string }>;
}

/** A single-entry text field the source-owned editor can change, and the page that shows it. */
export interface EditableContentText {
  providerId: string;
  modelId: string;
  entryId: string;
  fieldLabel: string;
  originalValue: string;
  pageTitle: string;
}

export interface DemoEditorContext {
  name: keyof typeof DEMO_EDITOR_HOSTS;
  hostDir: string;
  artifactDir: string;
  manifest: EditorManifest;
  project: SiteProject;
  seed: EditorSeed;
  assetCount: number;
  editableContent: EditableContentText;
}

function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
}

function findEditableContent(project: SiteProject): EditableContentText {
  const pages = (nodes: SitemapPage[]): SitemapPage[] => nodes.flatMap((node) => [node, ...pages(node.children ?? [])]);
  const sitemap = project.providers.sitemaps.find((row) => row.id === project.activeSitemap?.providerId)
    ?.records.find((row) => row.id === project.activeSitemap?.recordId)?.document;
  for (const provider of project.providers.content) {
    for (const model of provider.models) {
      if (model.document.kind !== "single") continue;
      const field = model.document.fields.find((candidate) => candidate.kind === "text");
      const entry = provider.entries.find((candidate) => candidate.modelId === model.id);
      const value = field && entry?.values[field.id];
      if (!field || !entry || typeof value !== "string" || !value) continue;
      const mapping = project.providers.mappings.flatMap((row) => row.records.map((record) => ({ providerId: row.id, record })))
        .find(({ record }) => record.document.contentModel.providerId === provider.id && record.document.contentModel.recordId === model.id);
      const page = mapping && pages(sitemap?.root ?? []).find((node) => node.source?.kind === "mapping"
        && node.source.ref?.providerId === mapping.providerId && node.source.ref.recordId === mapping.record.id);
      if (!page) continue;
      return { providerId: provider.id, modelId: model.id, entryId: entry.id, fieldLabel: field.label ?? field.id, originalValue: value, pageTitle: page.title };
    }
  }
  throw new Error("Editor seed has no single Content entry with a text field on a sitemap page.");
}

/** Load the selected host's verified artifact metadata for the browser spec. */
export async function loadDemoEditorContext(environment: NodeJS.ProcessEnv = process.env): Promise<DemoEditorContext> {
  const requested = environment.DEMO_EDITOR_NAME;
  if (!requested || !Object.hasOwn(DEMO_EDITOR_HOSTS, requested)) {
    throw new Error("Use test:browser:demo-editor so the runner supplies a named editor host.");
  }
  const name = requested as keyof typeof DEMO_EDITOR_HOSTS;
  const hostDir = resolveDemoEditorHost(name);
  const artifactDir = resolve(environment.DEMO_EDITOR_ARTIFACT_ROOT ?? join(hostDir, "dist-editor"));
  const [manifestSource, seedSource, projectSource] = await Promise.all([
    readFile(join(artifactDir, "demo-editor-manifest.json"), "utf8"),
    readFile(join(artifactDir, "demo-editor-seed.json"), "utf8"),
    readFile(join(hostDir, "site-project.json"), "utf8"),
  ]);
  const manifest = JSON.parse(manifestSource) as EditorManifest;
  const seed = JSON.parse(seedSource) as EditorSeed;
  const project = JSON.parse(projectSource) as SiteProject;
  assertRecord(manifest, "Demo editor manifest");
  assertRecord(seed, "Demo editor seed");
  if (manifest.hostId !== seed.hostId || manifest.projectId !== project.id || seed.project.id !== project.id) {
    throw new Error(`Demo editor ${name} artifact does not match its host project.`);
  }
  if (manifest.projectId !== seed.project.id || manifest.routes.length === 0) {
    throw new Error(`Demo editor ${name} artifact has no verified project routes.`);
  }
  return {
    name,
    hostDir,
    artifactDir,
    manifest,
    project,
    seed,
    assetCount: Object.keys(manifest.assets).length,
    editableContent: findEditableContent(project),
  };
}
