// `zudo-composer grammar` — build + render the composition grammar for agents.
//
// The CMS compositions root is workspace-scoped (`<compositionsDir>/workspace-
// v1-<id>/`): the browser resolves which workspace is active through the
// registry and sends it as a header on every composition request (see
// `plugins/composer-file-provider-plugin.mjs`). This CLI has no browser, so it
// repeats that same resolution — read the registry's current selection, then
// scope the compositions root with it — before loading the host's templates.
// A host with no selected workspace yet (freshly created, never seeded)
// contributes no templates; `buildGrammar` still returns the pack + openRoot.

import { lstat, readdir } from "node:fs/promises";
import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import { resolveWorkspaceRegistryRoot } from "../../plugins/workspace-domain-provider.mjs";
import { buildGrammar, type Grammar } from "../../src/composer/grammar";
import { createComponentCatalog } from "../../src/composer/model/types";
import type { CompositionDocument } from "../../src/composer/model/types";
import { createFilesystemCompositionStore } from "../../src/composer/storage/filesystem";
import { workspaceScopedRoot } from "../../src/shared/workspace-scope";
import { createFilesystemWorkspaceRegistry } from "../../src/app/workspace-filesystem/registry";
import { errorCode } from "../../src/shared/node-fs";
import type { ComposerPaths } from "../config/config";

export { renderGrammarMarkdown } from "../../src/composer/grammar";

export type GrammarHostPaths = Pick<ComposerPaths, "data" | "compositions" | "content" | "mappings" | "sitemaps">;

/** Only a missing or genuinely empty directory contributes nothing. A partial
 * registry must go through the normal storage and metadata checks. */
async function hasStorage(root: string): Promise<boolean> {
  const stats = await lstat(root).catch((cause: unknown) => {
    if (errorCode(cause) === "ENOENT") return undefined;
    throw cause;
  });
  if (!stats) return false;
  if (!stats.isDirectory()) throw new Error(`Expected a real storage directory at ${root}.`);
  return (await readdir(root)).length > 0;
}

/** The active workspace's compositions root, or `undefined` when none is selected. */
export async function resolveActiveCompositionsRoot(paths: GrammarHostPaths): Promise<string | undefined> {
  const registryRoot = resolveWorkspaceRegistryRoot(paths.data);
  if (!await hasStorage(registryRoot)) return undefined;
  const registry = await createFilesystemWorkspaceRegistry({ registryRoot, existingOnly: true });
  const active = await registry.open();
  if (!active) return undefined;
  if (active.status !== "ready") throw new Error("The selected workspace is not ready for grammar inspection.");
  return workspaceScopedRoot(paths.compositions, active.id);
}

export interface LoadGrammarTemplatesOptions {
  paths: GrammarHostPaths;
}

/** Read every Composition in the host's active workspace. */
export async function loadGrammarTemplates(options: LoadGrammarTemplatesOptions): Promise<CompositionDocument[]> {
  const compositionsRoot = await resolveActiveCompositionsRoot(options.paths);
  if (compositionsRoot === undefined || !await hasStorage(compositionsRoot)) return [];
  const store = await createFilesystemCompositionStore({
    compositionsRoot,
    readOnly: true,
    provideJsx: () => {
      throw new Error("zudo-composer grammar never generates JSX.");
    },
  });
  const { records } = await store.snapshot();
  return records.map((record) => record.document);
}

export interface BuildHostGrammarOptions {
  componentPack: ComponentPackManifest;
  paths: GrammarHostPaths;
}

/** Build the full-pack grammar from the host's resolved pack and active workspace. */
export async function buildHostGrammar(options: BuildHostGrammarOptions): Promise<Grammar> {
  const manifest = createComponentCatalog(options.componentPack);
  const templates = await loadGrammarTemplates({ paths: options.paths });
  return buildGrammar({ manifest, templates });
}

/** Narrow a built grammar to the one named template. */
export function selectGrammarTemplate(grammar: Grammar, templateId: string): Grammar {
  const template = grammar.templates.find((entry) => entry.id === templateId);
  if (template) return { ...grammar, templates: [template], unavailableTemplates: [] };
  const unavailable = grammar.unavailableTemplates.find((entry) => entry.id === templateId);
  if (unavailable) {
    throw new Error(`Global template "${templateId}" is unavailable: ${unavailable.reason}`);
  }
  throw new Error(`"${templateId}" is not a published Global template in this host.`);
}
