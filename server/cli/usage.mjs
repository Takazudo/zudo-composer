// @ts-check
// The help text of `zudo-composer`: every command under `zudo-composer --help`,
// one command under `zudo-composer <command> --help`. `hosted` and `sync` are
// listed here and print their own verb-level help.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { APP_ROOT } from "../../plugins/roots.mjs";

const TOOL = JSON.parse(readFileSync(resolve(APP_ROOT, "package.json"), "utf8"));

/** @type {string} */
export const TOOL_VERSION = TOOL.version;

const ROOT_OPTION = "--root <dir>     Host project root (default: the current directory).";

/**
 * In the order the overview lists them.
 * @type {Record<string, { synopsis: string, summary: string, options?: string }>}
 */
const COMMANDS = {
  mcp: { synopsis: "mcp", summary: "Serve read-only MCP over stdio from the trusted host directory." },
  init: {
    synopsis: "init <dir>",
    summary: "Create a populated host in a new directory.",
    options: `--hosted-auth   Include the private Teams Worker and local proof.
--name <name>   Lowercase npm package name (default: directory basename).
${TOOL.name === "@takazudo/zudo-composer" ? "" : `--runtime-rev <sha>  Pin a matching full Composer Git commit instead of preview archives.
--tool-tarball <file> --contract-tarball <file>
                Preview unpublished matching packages using temporary,
                isolated overrides. Both archives are required together.
`}                Creation runs install, generate, assets import and the ready
                workspace producer; it never upgrades an existing project.`,
  },
  dev: {
    synopsis: "dev",
    summary: "Start the authoring dev server, rooted at the current project.",
    options: `${ROOT_OPTION}
--port <number>  Port to listen on (0 picks a free one).
--host [addr]    Expose the server; bare --host listens on all addresses.
--strict-port    Fail instead of moving to the next free port.`,
  },
  edit: {
    synopsis: "edit <verb>",
    summary: `Run deterministic draft editing with one JSON request on stdin.
Verbs: inspect, resolve, plan, review, apply, receipt, discard,
supersede, undo.`,
    options: `${ROOT_OPTION}
--stdin, --json  Optional and without effect: the request is always JSON on
                 stdin, the response always JSON on stdout.`,
  },
  release: {
    synopsis: "release",
    summary: `Run the SiteProject release API (one JSON request on stdin, one
canonical JSON response on stdout).`,
  },
  "build-site": {
    synopsis: "build-site",
    summary: "Build and verify the host's static website in dist-site.",
    options: `${ROOT_OPTION}
--print-routes   Verify an existing artifact and print its routes as JSON.
--verify <dir>   Verify this artifact instead of building (relative to cwd).
                Combine with --print-routes to print this artifact's routes.
--source-revision <revision>
                Host revision to record or verify exactly (default: GITHUB_SHA
                when nonempty; omitted otherwise).`,
  },
  "build-hosted-editor": {
    synopsis: "build-hosted-editor",
    summary: `Build the Composer editor for a hosted CMS into dist-hosted-editor:
the host's pack, styles and project, saving Content to the hosted
authoring workspace. Serve it from the origin root.`,
    options: `${ROOT_OPTION}
--authoring <path>
                The hosted authoring server's base path, for example
                /projects/<id>/api/authoring (required).
--workspace <id> The server's providers.workspaceId (required).
--project <file> SiteProject JSON (relative to cwd; default:
                site-project.json under the host project root).
--out <dir>      Output directory (relative to cwd; default:
                dist-hosted-editor under the host project root).
--label <text>   Names where Content is saved (default: CMS workspace).
--site-files <dir>
                The site's own public files, listed read-only in Assets
                (relative to cwd; default: hostDocument.publicDir). The host
                serves them at their URLs.
--account-link <label>=[post:]<path>
                A link in the editor's account menu, for example Team=/team or
                "Sign out=post:/signout" (repeatable).`,
  },
  assets: {
    synopsis: "assets import [manifest]",
    summary: `Import a host asset manifest, or read { "manifest": "path" } on
stdin; write one canonical JSON response on stdout.`,
    options: `${ROOT_OPTION}
<manifest>      JSON manifest path, relative to the host root or absolute.
                Files are relative to the manifest directory. The resolved
                host config selects the asset store; reruns preserve edits.`,
  },
  generate: {
    synopsis: "generate",
    summary: "Generate site-project.json from site-project.ts.",
    options: `${ROOT_OPTION}
--check          Verify site-project.json is current without writing it.`,
  },
  grammar: {
    synopsis: "grammar",
    summary: `Print the composition grammar for agents: what each page kind's
region accepts, derived from the component pack and the host's
Global templates.`,
    options: `${ROOT_OPTION}
--json           Print the grammar object as JSON instead of Markdown.
--template <id>  Narrow output to the one named template.`,
  },
  seed: {
    synopsis: "seed",
    summary: `Publish and activate a committed SiteProject; print its release
identity and status (activated or unchanged) as JSON.`,
    options: `${ROOT_OPTION}
--from <file>    Committed project JSON (relative to cwd; default:
                site-project.json under the host project root).
--ready-workspace
                Produce a selected, complete, reproducible CMS workspace.
                Uses a disposable release; no host activation is needed.
                Identical output is unchanged; different existing state fails.
--output <dir>  With --ready-workspace, use this fresh output tree (relative
                to cwd), preserving the host's configured relative layout.
                Print release identity, status, directories and file digests.`,
  },
  hosted: {
    synopsis: "hosted <verb>",
    summary: `Sign in to a hosted installation (login, logout) and send a
reviewed publish plan to it (plan, publish). Run
\`zudo-composer hosted --help\`; guide shipped at
node_modules/zudo-composer/docs/hosted-teams.md.`,
  },
  sync: {
    synopsis: "sync <verb>",
    summary: `Artifacts sync of the saved data root: status, push, pull, clone.
Run \`zudo-composer sync --help\` for options; guide shipped at
node_modules/zudo-composer/docs/artifacts-sync.md.`,
  },
};

const indent = (/** @type {string} */ text, width = 2) => text.replace(/^(?=.)/gmu, " ".repeat(width));

/** @param {{ synopsis: string, summary: string }} entry */
function listed({ synopsis, summary }) {
  const body = indent(summary, 14);
  return synopsis.length < 12 ? `  ${synopsis.padEnd(12)}${body.trimStart()}` : `  ${synopsis}\n${body}`;
}

export const USAGE = `Usage: zudo-composer <command> [options]

Global options:
  -h, --help      Print this help; after a command, print that command's help.
  -v, --version   Print the installed zudo-composer version.

Commands:
${Object.values(COMMANDS).map(listed).join("\n")}
${Object.values(COMMANDS).flatMap(({ synopsis, options }) => options === undefined ? [] : [`
${synopsis.replace(/ [<[].*$/u, "")} options:
${indent(options)}
`]).join("")}`;

/**
 * One command's help, or the overview when `command` names none.
 * @param {string | undefined} command
 */
export function commandUsage(command) {
  if (command === undefined || !Object.hasOwn(COMMANDS, command)) return USAGE;
  const { synopsis, summary, options } = COMMANDS[command];
  return `Usage: zudo-composer ${synopsis}${options === undefined ? "" : " [options]"}

${summary}

Options:
${indent(`${options === undefined ? "" : `${options}\n`}-h, --help       Print this help.`)}
`;
}

/**
 * Answer a command line that asked for help or could not be parsed.
 * @param {{ command: string } | { error: string }} parsed
 * @param {string | undefined} command
 * @param {{ stdout: { write(text: string): unknown }, stderr: { write(text: string): unknown }, exitCode?: number | string | null }} proc
 */
export function answerUsage(parsed, command, proc = process) {
  if (!("error" in parsed)) {
    proc.stdout.write(commandUsage(command));
    return;
  }
  const known = command !== undefined && Object.hasOwn(COMMANDS, command);
  proc.stderr.write(`[zudo-composer] ${parsed.error}\nRun \`zudo-composer ${known ? `${command} --help\` for its usage` : "--help` for the list of commands"}.\n`);
  proc.exitCode = 1;
}
