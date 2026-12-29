#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const creator = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const args = process.argv.slice(2);
if (args.length === 1 && ["-h", "--help"].includes(args[0])) {
  const preview = creator.name === "@takazudo/create-zudo-composer" ? "" : " [--runtime-rev <sha> | --tool-tarball <file> --contract-tarball <file>]";
  console.log("create-zudo-composer <new-dir> [--name <package>] [--hosted-auth]" + preview);
} else {
  const manifest = import.meta.resolve("zudo-composer/package.json");
  const runtime = JSON.parse(await readFile(new URL(manifest), "utf8"));
  const expected = creator.name === "@takazudo/create-zudo-composer" ? "@takazudo/zudo-composer" : "zudo-composer";
  if (runtime.name !== expected || runtime.version !== creator.version ||
      runtime.bin?.["zudo-composer"] !== "./bin/zudo-composer.mjs") {
    throw new Error("Install the matching zudo-composer CLI before creating a project.");
  }
  // Run the public bin in this process so the initializer owns cancellation and cleanup.
  const cli = new URL(runtime.bin["zudo-composer"], manifest);
  process.argv = [process.execPath, fileURLToPath(cli), "init", ...args];
  if (args.includes("--runtime-rev")) process.env.ZUDO_CREATOR_ENTRY = fileURLToPath(import.meta.url);
  await import(cli.href);
}
