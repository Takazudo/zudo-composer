import { build } from "esbuild";
import assert from "node:assert/strict";

for (const name of ["worker", "mail"]) {
  const { metafile } = await build({
    entryPoints: [`hosted/${name}.mjs`], outfile: `dist/auth/${name}.mjs`,
    bundle: true, format: "esm", target: "es2022", loader: { ".css": "text" }, metafile: true,
  });
  for (const input of Object.keys(metafile.inputs)) {
    assert.doesNotMatch(input, /testing\.mjs|local\.mjs|playwright|miniflare|\/server\/cli\/|\/src\//);
  }
  assert.ok(Object.keys(metafile.inputs).some(path => path.endsWith("/server/hosted-teams/index.mjs")));
}
