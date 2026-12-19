// @ts-check
import { constants } from "node:fs";
import { access, appendFile, mkdtemp, writeFile } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

/** The first executable `pnpm` on PATH: the mise.toml package manager in CI. */
async function locatePnpm(/** @type {string} */ path) {
  for (const entry of path.split(delimiter)) {
    if (!isAbsolute(entry)) continue;
    const candidate = join(entry, "pnpm");
    try { await access(candidate, constants.X_OK); return candidate; } catch { /* keep looking */ }
  }
  throw new Error("No pnpm executable on PATH");
}

/** Expose only the CI-installed package manager outside node_modules.
 * Execute its original launcher in place: shell launchers use their own path
 * to locate pnpm, so moving or symlinking them changes their behavior.
 * @param {NodeJS.ProcessEnv} [env] */
export async function preparePackedPnpm(env = process.env) {
  for (const key of ["RUNNER_TEMP", "GITHUB_PATH"]) {
    if (!env[key]) throw new Error(`Missing CI package-manager setting: ${key}`);
  }
  const executable = await locatePnpm(env.PATH ?? "");
  const bin = await mkdtemp(join(/** @type {string} */ (env.RUNNER_TEMP), "packed-host-bin-"));
  const quoted = "'" + executable.replaceAll("'", "'\\''") + "'";
  await writeFile(join(bin, "pnpm"), `#!/bin/sh\nexec ${quoted} "$@"\n`, { mode: 0o755 });
  await appendFile(/** @type {string} */ (env.GITHUB_PATH), `${bin}\n`);
  return bin;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await preparePackedPnpm();
