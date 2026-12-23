// cf settings for the thirteen hosted-demo Workers. Select one with
// `cf <command> --mode <target key>`; scripts/hosted-demo/targets.mjs owns
// every value, and the assets directory is passed on the command line.
import { defineConfig } from "cf/config";
import { cloudflareConfigForMode } from "./scripts/hosted-demo/targets.mjs";

export default defineConfig(({ mode }) => cloudflareConfigForMode(mode));
