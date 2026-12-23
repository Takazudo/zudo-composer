// @ts-check

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { assertProductionDeliveryEnabled } from "./delivery-state.mjs";
import { verifyLiveWithRetries } from "./live-check.mjs";
import { resolveTarget } from "./targets.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
export const CF_BIN = resolve(root, "node_modules/.bin/cf");
export const DEPLOYMENT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000];
// A first rollout is also waiting on a hostname that did not exist a moment
// ago: the same call creates the custom domain's DNS records, and a resolver
// that answers with AAAA before A makes the first fetch fail outright on an
// IPv4-only runner. Measured: the ordinary ~7s live-check budget expired before
// zc-demo-*.zudolab.dev resolved on every path. Later rollouts never need this.
export const FIRST_DEPLOY_LIVE_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000, 30_000, 30_000];
export const FIRST_DEPLOY_LIVE_TIMEOUT_MS = 240_000;
const VERSION_ID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/** @typedef {import("./targets.mjs").DeployTarget} DeployTarget */

/** @param {DeployTarget | undefined} target @returns {DeployTarget} */
function requireTarget(target) {
  assert.ok(target, "Hosted-demo deployment target is required; pass a target explicitly or set HOSTED_DEMO_TARGET.");
  return target;
}

/** @param {Record<string, string | undefined>} environment @returns {"absent" | "partial" | "complete"} */
export function deploymentCredentialState(environment) {
  const token = Boolean([environment.CLOUDFLARE_API_TOKEN, environment.CLOUDFLARE_TOKEN].find((value) => value?.trim()));
  const account = Boolean(environment.CLOUDFLARE_ACCOUNT_ID?.trim());
  if (token && account) return "complete";
  if (!token && !account) return "absent";
  return "partial";
}

/** @param {Record<string, string | undefined>} environment @returns {{ token: string, accountId: string }} */
export function requireDeploymentCredentials(environment) {
  const state = deploymentCredentialState(environment);
  if (state === "absent") throw new Error("Missing Cloudflare deployment credentials: set CLOUDFLARE_API_TOKEN (or CLOUDFLARE_TOKEN) and CLOUDFLARE_ACCOUNT_ID.");
  if (state === "partial") throw new Error("Partial Cloudflare deployment credentials: set a Cloudflare API token (CLOUDFLARE_API_TOKEN or CLOUDFLARE_TOKEN) and CLOUDFLARE_ACCOUNT_ID.");
  const token = [environment.CLOUDFLARE_API_TOKEN, environment.CLOUDFLARE_TOKEN].find((value) => value?.trim())?.trim() ?? "";
  const accountId = environment.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
  return { token, accountId };
}

/** @param {string} text @param {Record<string, string | undefined>} environment @returns {string} */
function redact(text, environment) {
  let result = text;
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_TOKEN"]) {
    const value = environment[name];
    if (value) result = result.split(value).join("[redacted]");
  }
  return result;
}

/**
 * @param {string} file
 * @param {string[]} args
 * @param {{ cwd?: string, environment?: Record<string, string | undefined>, timeoutMs?: number }} [options]
 */
export async function runCommand(file, args, options = {}) {
  const environment = options.environment ?? process.env;
  try {
    const result = await execFileAsync(file, args, {
      cwd: options.cwd ?? root,
      env: /** @type {NodeJS.ProcessEnv} */ (environment),
      maxBuffer: 2 * 1024 * 1024,
      timeout: options.timeoutMs ?? 120_000,
    });
    return { stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const failure = /** @type {{ stdout?: string, stderr?: string, message?: string, code?: number | string }} */ (error);
    const output = redact(`${failure.stdout ?? ""}${failure.stderr ?? ""}`.trim(), environment);
    throw new Error(`${file} ${args.join(" ")} failed${failure.code === undefined ? "" : ` with exit ${failure.code}`}${output ? `:\n${output}` : ""}`, { cause: error });
  }
}

/** @param {string} output @returns {unknown} */
export function parseCloudflareJson(output) {
  const ansiEscapePattern = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`, "g");
  const clean = output.replaceAll(ansiEscapePattern, "").trim();
  try {
    return JSON.parse(clean);
  } catch (error) {
    throw new Error(`cf JSON output was not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/**
 * Run the pinned cf CLI from the repository root, where cloudflare.config.ts
 * lives. cf reads only CLOUDFLARE_API_TOKEN, so a CLOUDFLARE_TOKEN secret is
 * copied into it. NO_COLOR keeps its stderr parseable.
 * @param {string[]} args @param {{ environment?: Record<string, string | undefined>, runner?: typeof runCommand }} [options]
 */
export async function runCf(args, options = {}) {
  /** @type {Record<string, string | undefined>} */
  const environment = { ...process.env, ...(options.environment ?? {}), NO_COLOR: "1" };
  const credentials = deploymentCredentialState(environment) === "complete" ? requireDeploymentCredentials(environment) : undefined;
  if (credentials && !environment.CLOUDFLARE_API_TOKEN?.trim()) environment.CLOUDFLARE_API_TOKEN = credentials.token;
  const runner = options.runner ?? runCommand;
  return runner(CF_BIN, args, { cwd: root, environment });
}

/**
 * cf prints the API `result`. Accept the bare list or the object that wraps it
 * (`deployments` for deployments, `items` for paged listings).
 * @param {unknown} value @param {string} key @param {string} label @returns {Array<Record<string, unknown>>}
 */
function listResult(value, key, label) {
  if (Array.isArray(value)) return records(value, label);
  const wrapper = record(value, label);
  for (const candidate of [key, "items", "result"]) if (Array.isArray(wrapper[candidate])) return records(wrapper[candidate], label);
  throw new Error(`${label} must be an array or an object with a ${key} array`);
}

/** @param {unknown} value @param {string} label @returns {Record<string, unknown>} */
function record(value, label) {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), `${label} must be an object`);
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {unknown} value @param {string} label @returns {Array<Record<string, unknown>>} */
function records(value, label) {
  assert.ok(Array.isArray(value), `${label} must be an array`);
  return value.map((item) => record(item, label));
}

/** @param {Record<string, unknown>} deployment @returns {string | undefined} */
export function singleVersionId(deployment) {
  const versions = deployment.versions;
  if (!Array.isArray(versions) || versions.length !== 1) return undefined;
  const traffic = record(versions[0], "deployment version");
  if (Number(traffic.percentage) !== 100 || typeof traffic.version_id !== "string" || !traffic.version_id) return undefined;
  return traffic.version_id;
}

/** @param {Array<Record<string, unknown>>} deployments @returns {Array<Record<string, unknown>>} */
export function sortDeploymentsNewestFirst(deployments) {
  return [...deployments].sort((left, right) => {
    const leftDate = Date.parse(String(left.created_on ?? ""));
    const rightDate = Date.parse(String(right.created_on ?? ""));
    assert.ok(Number.isFinite(leftDate) && Number.isFinite(rightDate), "Cloudflare deployments must have valid created_on timestamps");
    return rightDate - leftDate || String(right.id ?? "").localeCompare(String(left.id ?? ""));
  });
}

/**
 * Capture the active deployment and a single-version rollback target. cf lists
 * the active deployment first, but this sorts independently before selecting
 * either deployment rather than trusting the listing order.
 *
 * @param {{ deployments: unknown, versions: unknown }} input
 */
export function captureDeploymentState({ deployments, versions }) {
  const deploymentList = sortDeploymentsNewestFirst(records(deployments, "Cloudflare deployments"));
  const versionList = records(versions, "Cloudflare versions");
  assert.ok(deploymentList.length > 0, "Cloudflare returned no deployments; refusing to mutate production");

  const activeDeployment = deploymentList[0];
  const activeDeploymentId = activeDeployment.id;
  const activeVersionId = singleVersionId(activeDeployment);
  assert.ok(typeof activeDeploymentId === "string" && activeDeploymentId, "Active Cloudflare deployment has no ID");
  assert.ok(activeVersionId, "Active Cloudflare deployment is not a single version at 100%; refusing automatic rollback setup");

  const activeVersion = versionList.find((version) => version.id === activeVersionId);
  assert.ok(activeVersion, `Active version ${activeVersionId} was not present in the cf versions list`);

  // The rollback target is the exact single-version deployment that was active
  // before this run. Never infer an arbitrary older version: an uploaded but
  // not-yet-deployed version can appear in `versions list`, and may not be the
  // bytes currently serving the custom domain.
  const rollbackDeployment = activeDeployment;
  const rollbackVersionId = activeVersionId;

  return {
    activeDeploymentId,
    activeVersionId,
    activeCreatedOn: String(activeDeployment.created_on),
    rollbackDeploymentId: activeDeploymentId,
    rollbackVersionId,
    rollbackCreatedOn: String(rollbackDeployment.created_on),
  };
}

/** @param {string} output @returns {string | undefined} */
export function parseUploadedVersionId(output) {
  const matches = [
    ...output.matchAll(/Worker\s+Version\s+ID:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi),
    ...output.matchAll(/"version_id"\s*:\s*"([0-9a-f-]{36})"/gi),
  ];
  const id = matches.at(-1)?.[1];
  return id && VERSION_ID_PATTERN.test(id) ? id : undefined;
}

// Keep a descriptive compatibility export for focused callers. Deployment
// code uses the upload-specific name and never infers an active version.
export const parseDeployedVersionId = parseUploadedVersionId;

// Cloudflare's API error for a script that was never uploaded. cf prints the
// numeric code in its JSON error record (non-interactive runs) or as `[10007]`,
// and the message wording varies by endpoint, so match the code and spellings.
const WORKER_NOT_FOUND_PATTERN = /"code"\s*:\s*10007\b|\[(?:code:\s*)?10007\]|script_not_found|Worker not found|workers\.api\.error\.not_found/i;

/** @param {unknown} error @returns {boolean} */
export function isWorkerNotFound(error) {
  return WORKER_NOT_FOUND_PATTERN.test(error instanceof Error ? error.message : String(error));
}

/** @template T @param {() => Promise<T>} work @returns {Promise<{ value?: T, error?: unknown }>} */
async function settle(work) {
  try {
    return { value: await work() };
  } catch (error) {
    return { error };
  }
}

/** @param {DeployTarget} target @param {{ environment?: Record<string, string | undefined>, runner?: typeof runCommand }} [options] */
async function listDeployments(target, options = {}) {
  const result = await runCf(["workers", "deployments", "list", "--worker", target.workerName, "--mode", target.cloudflareMode], options);
  return listResult(parseCloudflareJson(result.stdout), "deployments", "Cloudflare deployments");
}

/** @param {DeployTarget} target @param {{ environment?: Record<string, string | undefined>, runner?: typeof runCommand }} [options] */
async function listVersions(target, options = {}) {
  const result = await runCf(["workers", "versions", "list", "--worker", target.workerName, "--mode", target.cloudflareMode], options);
  return listResult(parseCloudflareJson(result.stdout), "items", "Cloudflare versions");
}

/** @param {DeployTarget} target @param {{ environment?: Record<string, string | undefined>, runner?: typeof runCommand }} [options] */
async function currentDeployment(target, options = {}) {
  const deployments = await listDeployments(target, options);
  const sorted = sortDeploymentsNewestFirst(deployments);
  assert.ok(sorted.length > 0, "Cloudflare returned no active deployment after upload");
  const activeVersionId = singleVersionId(sorted[0]);
  assert.ok(activeVersionId, "Cloudflare active deployment is not a single 100% version");
  return { deployment: sorted[0], activeVersionId };
}

/** @param {{ deployment: Record<string, unknown>, activeVersionId: string }} current @param {{ activeDeploymentId: string, activeVersionId: string }} expected */
function assertCapturedActive(current, expected) {
  assert.equal(
    current.deployment.id,
    expected.activeDeploymentId,
    `Cloudflare active deployment changed during rollout: expected ${expected.activeDeploymentId}, received ${String(current.deployment.id)}`,
  );
  assert.equal(
    current.activeVersionId,
    expected.activeVersionId,
    `Cloudflare active version changed during rollout: expected ${expected.activeVersionId}, received ${current.activeVersionId}`,
  );
  return current;
}

/**
 * Rollback state for a Worker that already exists, or the first-deploy marker
 * when Cloudflare has no such script yet.
 *
 * A Worker whose very first version has not been uploaded has no deployments
 * and no rollback target, so the ordinary capture can never succeed for it —
 * that is the entire reason a new target's first rollout needs its own path.
 * Both listings must agree the script is missing: a Worker that answers one
 * listing and reports "not found" for the other is an unexplained state, and
 * still fails closed before any mutation.
 *
 * @param {DeployTarget} target
 * @param {{ environment?: Record<string, string | undefined>, runner?: typeof runCommand }} options
 * @returns {Promise<{ firstDeploy: true } | ({ firstDeploy: false } & ReturnType<typeof captureDeploymentState>)>}
 */
async function captureRolloutState(target, options) {
  const [deployments, versions] = await Promise.all([
    settle(() => listDeployments(target, options)),
    settle(() => listVersions(target, options)),
  ]);
  if (isWorkerNotFound(deployments.error) && isWorkerNotFound(versions.error)) return { firstDeploy: true };
  // A single not-found response means Cloudflare has a partial first-deploy
  // state (the Worker exists, but one of its deployment APIs cannot see a
  // bound deployment). Never bootstrap that state with plain `deploy`: the
  // operator must remove the partial Worker and rerun this target.
  if (deployments.error || versions.error) {
    const error = deployments.error ?? versions.error;
    const notFoundError = [deployments.error, versions.error].find(isWorkerNotFound);
    if (notFoundError) throw partialFirstDeploymentError(target, notFoundError);
    throw error;
  }
  try {
    return { firstDeploy: false, ...captureDeploymentState({ deployments: deployments.value, versions: versions.value }) };
  } catch (error) {
    // A Worker that was created without its custom-domain deployment has
    // listings, but no safe active deployment to capture. Fail closed with
    // the runbook instead of calling the first-deploy path.
    throw partialFirstDeploymentError(target, error);
  }
}

/** @param {DeployTarget} target @param {unknown} cause @returns {Error} */
function partialFirstDeploymentError(target, cause) {
  const failure = cause instanceof Error ? cause : new Error(String(cause));
  return new Error(
    `${failure.message}; ${target.workerName} has a partial first-deploy state. ${partialFirstDeploymentRunbook(target)}`,
    { cause },
  );
}

/** @param {DeployTarget} target @returns {string} */
function partialFirstDeploymentRunbook(target) {
  return `Runbook: delete the partial Worker, then rerun target ${target.key}.`;
}

/**
 * A rollout that reached the rollback path proved a prior active deployment in
 * preflight, so it was never in a partial-first-deploy state and the Worker
 * must not be deleted. Only the failed-rollback branch leaves production in an
 * operator-visible state, and what it needs is a manual version restore.
 * @param {DeployTarget} target
 * @param {string} rollbackVersionId
 * @returns {string}
 */
function failedRollbackRunbook(target, rollbackVersionId) {
  return `Runbook: check which version ${target.workerName} is serving and restore ${rollbackVersionId} manually before rerunning target ${target.key}.`;
}

/**
 * @param {{ target?: DeployTarget, artifactDirectory?: string, expectedSourceRevision?: string, environment?: Record<string, string | undefined>, runner?: typeof runCommand, artifactVerifier?: import("./targets.mjs").ArtifactVerifier }} [options]
 */
export async function preflightDeployment(options = {}) {
  const target = requireTarget(options.target);
  const artifactDirectory = options.artifactDirectory ?? target.artifactDirectory;
  const expectedSourceRevision = options.expectedSourceRevision;
  const environment = options.environment ?? process.env;
  const runner = options.runner ?? runCommand;
  const artifactVerifier = options.artifactVerifier ?? target.verifyArtifact;
  const resolvedArtifactDirectory = resolve(artifactDirectory);
  const expectedArtifactDirectory = resolve(target.artifactDirectory);
  assert.equal(
    resolvedArtifactDirectory,
    expectedArtifactDirectory,
    `${target.workerName} deployment must verify and upload ${expectedArtifactDirectory}; received ${resolvedArtifactDirectory}`,
  );
  const credentials = requireDeploymentCredentials(environment);
  const artifact = await artifactVerifier({ directory: resolvedArtifactDirectory, expectedSourceRevision });
  assert.equal(typeof artifact.root, "string", `${target.workerName} artifact verifier must return its checked directory`);
  assert.equal(resolve(artifact.root), resolvedArtifactDirectory, `${target.workerName} artifact verifier checked a different directory`);
  if (target.kind === "doc-site") {
    assert.ok(typeof expectedSourceRevision === "string" && expectedSourceRevision.length === 40 && /^[a-f0-9]{40}$/u.test(expectedSourceRevision), "Documentation deployment requires a full expected source Git SHA");
    assert.equal(artifact.manifest.sourceRevision, expectedSourceRevision, "Documentation artifact must record the expected source Git SHA");
  }
  const sourceRevision = artifact.manifest.sourceRevision;
  assert.ok(typeof sourceRevision === "string" && sourceRevision.length === 40 && /^[a-f0-9]{40}$/u.test(sourceRevision), `${target.workerName} deployment requires a full source Git SHA`);
  await runCf(["auth", "whoami", "--mode", target.cloudflareMode], { environment, runner });
  const state = await captureRolloutState(target, { environment, runner });
  try {
    await runCf(["deploy", resolvedArtifactDirectory, "--mode", target.cloudflareMode, "--dry-run"], { environment, runner });
  } catch (error) {
    if (state.firstDeploy) throw error;
    throw new Error(`${error instanceof Error ? error.message : String(error)}; ${partialFirstDeploymentRunbook(target)}`, { cause: error });
  }
  return { artifact: { ...artifact, manifest: { ...artifact.manifest, sourceRevision } }, artifactDirectory: resolvedArtifactDirectory, state, credentials, target };
}

/**
 * @param {{ target?: DeployTarget, expectedVersionId: string, environment?: Record<string, string | undefined>, runner?: typeof runCommand, retryDelaysMs?: number[], delayImpl?: (milliseconds: number) => Promise<void> }} options
 */
export async function waitForVersion(options) {
  const target = requireTarget(options.target);
  const expectedVersionId = options.expectedVersionId;
  const environment = options.environment;
  const runner = options.runner;
  const retryDelaysMs = options.retryDelaysMs ?? DEPLOYMENT_RETRY_DELAYS_MS;
  const delayImpl = options.delayImpl ?? ((milliseconds) => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds)));
  let lastError;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      const current = await currentDeployment(target, { environment, runner });
      if (current.activeVersionId === expectedVersionId) return current;
      lastError = new Error(`Cloudflare is serving ${current.activeVersionId}; expected ${expectedVersionId}`);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
    if (attempt === retryDelaysMs.length) break;
    await delayImpl(retryDelaysMs[attempt]);
  }
  throw lastError ?? new Error(`Cloudflare did not restore version ${expectedVersionId}`);
}

/**
 * Send 100% of traffic to one known version. Cloudflare's deployments API has
 * no message field, so the rollout tag and message live on the version only.
 * @param {DeployTarget} target @param {string} versionId
 * @param {{ environment?: Record<string, string | undefined>, runner?: typeof runCommand }} options
 */
async function activateSingleVersion(target, versionId, options) {
  assert.match(versionId, VERSION_ID_PATTERN, `Refusing to deploy a malformed ${target.workerName} version ID`);
  await runCf([
    "workers",
    "deployments",
    "create",
    "--worker",
    target.workerName,
    "--mode",
    target.cloudflareMode,
    "--strategy",
    "percentage",
    "--versions",
    JSON.stringify([{ version_id: versionId, percentage: 100 }]),
  ], options);
}

/** @param {string} sourceRevision @param {Record<string, string | undefined>} environment @returns {{ tag: string, message: string }} */
export function rolloutIdentity(sourceRevision, environment) {
  const runId = environment.HOSTED_DEMO_RUN_ID?.trim() || `local-${process.pid}`;
  assert.match(runId, /^[A-Za-z0-9_.-]+$/, "Hosted deployment run ID contains unsupported tag characters");
  const tag = `hosted-demo-${runId}-${sourceRevision.slice(0, 12)}`;
  return { tag, message: `hosted demo ${sourceRevision} (${tag})` };
}

/** @param {unknown} value @returns {Error} */
function asError(value) {
  return value instanceof Error ? value : new Error(String(value));
}

/**
 * Create a target's very first deployment.
 *
 * This path exists because the ordinary rollout cannot bootstrap a Worker:
 * `cf workers versions create` + `cf workers deployments create` never apply
 * the config's custom domain, so a Worker first created that way would serve
 * nothing on its domain, and there is no active deployment to capture as a
 * rollback target either. Plain `cf deploy` creates the script, uploads the
 * assets, deploys the version and binds `domains` in one call. The active
 * version ID is then read back from Cloudflare rather than parsed out of the
 * command's output.
 *
 * Nothing is rolled back when live verification fails: the only prior state is
 * "the Worker does not exist", which a rollback cannot restore. The command
 * fails red with the created version named, and the next run takes the ordinary
 * versioned path against it.
 *
 * @param {{ preflight: Awaited<ReturnType<typeof preflightDeployment>>, target: DeployTarget, baseUrl: string, environment: Record<string, string | undefined>, runner: typeof runCommand, liveVerifier: (options: { baseUrl: string, artifactDirectory: string, expectedSourceRevision: string, retryDelaysMs?: number[], overallTimeoutMs?: number }) => Promise<{ routes: unknown[], assets: unknown[], manifest: unknown }> }} options
 */
async function createFirstDeployment({ preflight, target, baseUrl, environment, runner, liveVerifier }) {
  console.log(`${target.workerName} has no deployments on Cloudflare; creating its first one and binding ${target.domain}.`);
  const rollout = rolloutIdentity(preflight.artifact.manifest.sourceRevision, environment);
  await runCf([
    "deploy",
    preflight.artifactDirectory,
    "--mode",
    target.cloudflareMode,
    "--tag",
    rollout.tag,
    "--message",
    rollout.message,
  ], { environment, runner });
  const created = await currentDeployment(target, { environment, runner });
  const deployedVersionId = created.activeVersionId;
  console.log(`Created ${target.workerName} version ${deployedVersionId}; beginning bounded live verification at ${baseUrl}.`);
  const proof = await liveVerifier({
    baseUrl,
    artifactDirectory: preflight.artifactDirectory,
    expectedSourceRevision: preflight.artifact.manifest.sourceRevision,
    retryDelaysMs: FIRST_DEPLOY_LIVE_RETRY_DELAYS_MS,
    overallTimeoutMs: FIRST_DEPLOY_LIVE_TIMEOUT_MS,
  }).catch((error) => {
    const failure = asError(error);
    throw new Error(`${failure.message}; first ${target.workerName} deployment ${deployedVersionId} stays active — there is no earlier version to roll back to`, { cause: error });
  });
  console.log(`${target.workerName} live verification passed for first version ${deployedVersionId}: ${proof.routes.length} routes and ${proof.assets.length} assets.`);
  return { preflight, deployedVersionId, proof };
}

/**
 * Deploy the exact checked-in artifact, verify its live manifest/assets/routes,
 * and rollback only when the still-active version is this invocation's upload.
 * A smoke failure always remains a failed command even when rollback succeeds.
 *
 * @param {{ target?: DeployTarget, artifactDirectory?: string, expectedSourceRevision?: string, baseUrl?: string, environment?: Record<string, string | undefined>, runner?: typeof runCommand, artifactVerifier?: import("./targets.mjs").ArtifactVerifier, liveVerifier?: typeof verifyLiveWithRetries, retryDelaysMs?: number[], delayImpl?: (milliseconds: number) => Promise<void> }} [options]
 */
export async function deployHostedDemo(options = {}) {
  const target = requireTarget(options.target);
  const artifactDirectory = options.artifactDirectory ?? target.artifactDirectory;
  const expectedSourceRevision = options.expectedSourceRevision;
  const baseUrl = options.baseUrl ?? `https://${target.domain}`;
  const environment = options.environment ?? process.env;
  const runner = options.runner ?? runCommand;
  const artifactVerifier = options.artifactVerifier ?? target.verifyArtifact;
  // Bind this invocation's target into the shared live verifier so callers
  // that override `liveVerifier` (tests) keep the plain three-key call below.
  const liveVerifier = options.liveVerifier ?? ((liveOptions) => verifyLiveWithRetries({
    ...liveOptions,
    target,
    onRetry: ({ attempt, delayMs, error }) => console.warn(`${target.workerName} live check attempt ${attempt} failed (${error.message}); retrying in ${delayMs}ms.`),
  }));
  const retryDelaysMs = options.retryDelaysMs ?? DEPLOYMENT_RETRY_DELAYS_MS;
  const delayImpl = options.delayImpl ?? ((milliseconds) => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds)));
  const preflight = await preflightDeployment({ target, artifactDirectory, expectedSourceRevision, environment, runner, artifactVerifier });
  if (preflight.state.firstDeploy) {
    return createFirstDeployment({ preflight, target, baseUrl, environment, runner, liveVerifier });
  }
  console.log(`Captured active deployment ${preflight.state.activeDeploymentId} (version ${preflight.state.activeVersionId}); rollback target ${preflight.state.rollbackVersionId}.`);

  let deployedVersionId;
  let activationAttempted = false;
  const rollout = rolloutIdentity(preflight.artifact.manifest.sourceRevision, environment);
  try {
    // Upload creates a known, inactive Version. Do not request activation until
    // cf has returned that exact ID; a lost response therefore fails safely
    // before production traffic can change.
    const uploadResult = await runCf([
      "workers",
      "versions",
      "create",
      preflight.artifactDirectory,
      "--mode",
      target.cloudflareMode,
      "--tag",
      rollout.tag,
      "--message",
      rollout.message,
    ], { environment, runner });
    deployedVersionId = parseUploadedVersionId(`${uploadResult.stdout}\n${uploadResult.stderr}`);
    assert.ok(deployedVersionId, "cf workers versions create did not return a version ID; refusing to activate an unknown upload");
    assertCapturedActive(await currentDeployment(target, { environment, runner }), preflight.state);

    // Set ownership before invoking the command. cf can return a
    // non-zero exit after Cloudflare accepted the replacement, so the catch
    // path must still be able to prove and recover this exact version.
    assertCapturedActive(await currentDeployment(target, { environment, runner }), preflight.state);
    activationAttempted = true;
    await activateSingleVersion(target, deployedVersionId, { environment, runner });
    await waitForVersion({ target, expectedVersionId: deployedVersionId, environment, runner, retryDelaysMs, delayImpl });
    console.log(`Uploaded ${target.workerName} version ${deployedVersionId}; beginning bounded live verification at ${baseUrl}.`);
    const proof = await liveVerifier({ baseUrl, artifactDirectory: preflight.artifactDirectory, expectedSourceRevision: preflight.artifact.manifest.sourceRevision });
    console.log(`${target.workerName} live verification passed for version ${deployedVersionId}: ${proof.routes.length} routes and ${proof.assets.length} assets.`);
    return { preflight, deployedVersionId, proof };
  } catch (error) {
    const failure = asError(error);
    if (!deployedVersionId || !activationAttempted) throw failure;

    try {
      const current = await currentDeployment(target, { environment, runner });
      assert.equal(current.activeVersionId, deployedVersionId, `Refusing automatic rollback: production now serves ${current.activeVersionId}, not this rollout ${deployedVersionId}`);
      // The rollback is a deployment of the captured version. cf does not pass
      // --bypass-deployment-checks, so a rollback Cloudflare would block (for
      // example across a secret change) fails closed into the runbook below.
      await activateSingleVersion(target, preflight.state.rollbackVersionId, { environment, runner });
      await waitForVersion({ target, expectedVersionId: preflight.state.rollbackVersionId, environment, runner, retryDelaysMs, delayImpl });
      throw new Error(`${failure.message}; automatic rollback to ${preflight.state.rollbackVersionId} completed and was verified`, { cause: error });
    } catch (rollbackError) {
      const rollbackFailure = asError(rollbackError);
      if (rollbackFailure.message.startsWith(`${failure.message}; automatic rollback to ${preflight.state.rollbackVersionId} completed`)) throw rollbackFailure;
      throw new Error(`${failure.message}; automatic rollback failed or was refused: ${rollbackFailure.message}; ${failedRollbackRunbook(target, preflight.state.rollbackVersionId)}`, { cause: rollbackError });
    }
  }
}

/** @param {string[]} argv @returns {Record<string, string | undefined>} */
function parseArguments(argv) {
  /** @type {Record<string, string | undefined>} */
  const options = {};
  const args = [...argv];
  if (args[0] === "--") args.shift();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2).replaceAll("-", "_");
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${arg} requires a value`);
    options[key] = value;
    index += 1;
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  assertProductionDeliveryEnabled();
  const options = parseArguments(process.argv.slice(2));
  const target = resolveTarget(options.target ?? process.env.HOSTED_DEMO_TARGET);
  await deployHostedDemo({
    target,
    artifactDirectory: options.artifact ?? process.env.HOSTED_DEMO_ARTIFACT,
    expectedSourceRevision: options.expected_sha ?? process.env.HOSTED_DEMO_EXPECTED_SHA,
    baseUrl: options.base_url ?? process.env.HOSTED_DEMO_BASE_URL,
  });
}
