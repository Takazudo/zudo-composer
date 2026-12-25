// @ts-check
// Builds the Composer editor for a hosted CMS: the host's pack, styles and project, with Content saved to the hosted
// authoring workspace (zudo-composer/hosted-authoring/server with `providers`).
import { execFile as execFileCallback } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";

const execFile = promisify(execFileCallback);
const root = resolve(import.meta.dirname, "..");
const vite = resolve(dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin/vite.js");
const usage = "Usage: node scripts/build-hosted-editor.mjs <host-dir> --authoring /projects/<id>/api/authoring --workspace <id> [--project site-project.json] [--out dist-hosted-editor] [--label \"Pinsel CMS\"]";

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  authoring: { type: "string" }, workspace: { type: "string" }, project: { type: "string" }, out: { type: "string" }, label: { type: "string" },
} });
if (positionals.length !== 1 || !values.authoring || !values.workspace) throw new Error(usage);
const env = {
  ...process.env,
  // An editor artifact is only ever a production build; never let an inherited NODE_ENV ship the dev JSX runtime.
  NODE_ENV: "production",
  ZUDO_HOSTED_EDITOR_HOST: resolve(positionals[0]),
  ZUDO_HOSTED_EDITOR_AUTHORING: values.authoring,
  ZUDO_HOSTED_EDITOR_WORKSPACE: values.workspace,
  ...(values.project ? { ZUDO_HOSTED_EDITOR_PROJECT: values.project } : {}),
  ...(values.out ? { ZUDO_HOSTED_EDITOR_OUT: values.out } : {}),
  ...(values.label ? { ZUDO_HOSTED_EDITOR_LABEL: values.label } : {}),
};
const { stdout, stderr } = await execFile(process.execPath, [vite, "build", "--config", resolve(root, "vite.hosted-editor.config.ts")], { cwd: root, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
process.stdout.write(stdout);
process.stderr.write(stderr);
