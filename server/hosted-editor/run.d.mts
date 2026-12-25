import type { InlineConfig } from "vite";

export interface BuildHostedEditorOptions {
  /** Absolute resolved host path; defaults to the current working directory. */
  workspaceRoot?: string;
  /** The hosted authoring server's base path, for example `/projects/pinsel/api/authoring`. */
  authoringBase: string;
  /** The server's `providers.workspaceId`. */
  workspaceId: string;
  /** Absolute SiteProject JSON path; defaults to `<host>/site-project.json`. */
  projectPath?: string;
  /** Absolute output directory; defaults to `<host>/dist-hosted-editor`. */
  outDir?: string;
  /** Names where Content is saved, for example "Pinsel CMS". */
  label?: string;
  /** Absolute directory of the site's own public files listed read-only in Assets; see `siteFilesDir` in the Vite config. */
  siteFilesDir?: string;
  /** Links in the editor's account menu, e.g. `{ label: "Team", href: "/team" }`, `{ label: "Sign out", href: "/signout", method: "post" }`. */
  accountLinks?: { label: string; href: string; method?: "get" | "post" }[];
}

export function runHostedEditorBuild(
  options: BuildHostedEditorOptions,
  deps?: { build?: (config: InlineConfig) => Promise<unknown> },
): Promise<{ outDir: string }>;
