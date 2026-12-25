import type { spawn as nodeSpawn } from "node:child_process";
import type { ViteDevServer } from "vite";
import type { ComposerProcess } from "./supervise.d.mts";
import type { BuildSiteOptions } from "../site-build/run.mjs";

export const EDIT_ENTRY_PATH: string;
export const RELEASE_ENTRY_PATH: string;
export const BUILD_SITE_ENTRY_PATH: string;
export const BUILD_HOSTED_EDITOR_ENTRY_PATH: string;
export const ASSETS_IMPORT_ENTRY_PATH: string;
export const SEED_ENTRY_PATH: string;
export const GENERATE_ENTRY_PATH: string;
export const GRAMMAR_ENTRY_PATH: string;
export const INIT_ENTRY_PATH: string;
export const SYNC_ENTRY_PATH: string;
export const CLOSE_GRACE_MS: number;

export interface SeedOptions {
  /** Absolute resolved host path; defaults to the current working directory. */
  workspaceRoot?: string;
  /** Absolute resolved JSON source; defaults to site-project.json in the host root. */
  from?: string;
  /** Produce a reproducible selected CMS workspace through the seed service. */
  readyWorkspace?: boolean;
  /** Absolute output tree for --ready-workspace; default is the host root. */
  outputRoot?: string;
}

export interface GenerateOptions {
  /** Absolute resolved host path; defaults to the current working directory. */
  workspaceRoot?: string;
  /** Compare generated output without writing site-project.json. */
  check?: boolean;
}

export interface GrammarOptions {
  /** Absolute resolved host path; defaults to the current working directory. */
  workspaceRoot?: string;
  /** Print the grammar object as JSON instead of Markdown. */
  json?: boolean;
  /** Narrow output to the one named template id. */
  template?: string;
}

export type ParsedComposerCommand =
  | { command: "init"; options: import("../creator/init.mjs").InitOptions }
  | { command: "version" }
  | { command: "mcp" }
  | { command: "dev"; options: Record<string, unknown> }
  | { command: "release"; rest: string[] }
  | { command: "edit"; rest: string[] }
  | { command: "sync"; rest: string[] }
  | { command: "build-site"; options: BuildSiteOptions }
  | { command: "build-hosted-editor"; options: import("../hosted-editor/run.d.mts").BuildHostedEditorOptions }
  | { command: "assets-import"; options: { workspaceRoot?: string; manifest?: string } }
  | { command: "generate"; options: GenerateOptions }
  | { command: "grammar"; options: GrammarOptions }
  | { command: "seed"; options: SeedOptions }
  | { command: "help" }
  | { error: string };

export function parseArguments(argv: string[]): ParsedComposerCommand;
export function superviseDevServer<T extends { close(): Promise<void> }>(server: T, proc?: ComposerProcess): T;

export function runComposerCli(
  argv: string[],
  deps?: {
    proc?: ComposerProcess;
    start?: (options: Record<string, unknown>) => Promise<{ server: ViteDevServer }>;
    spawn?: typeof nodeSpawn;
    exists?: (path: string) => boolean;
  },
): Promise<ViteDevServer | undefined>;
