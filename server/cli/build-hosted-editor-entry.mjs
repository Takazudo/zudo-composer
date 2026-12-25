// @ts-check
// The supervised child behind `zudo-composer build-hosted-editor`.
import { parseArguments } from "./run.mjs";
import { answerUsage } from "./usage.mjs";
import { runHostedEditorBuild } from "../hosted-editor/run.mjs";

const parsed = parseArguments(["build-hosted-editor", ...process.argv.slice(2)]);
if ("error" in parsed || parsed.command !== "build-hosted-editor") answerUsage(parsed, "build-hosted-editor");
else {
  try {
    const { outDir } = await runHostedEditorBuild(parsed.options);
    process.stdout.write(`Hosted editor built: ${outDir}\n`);
  } catch (error) {
    process.stderr.write(`[zudo-composer] build-hosted-editor failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
