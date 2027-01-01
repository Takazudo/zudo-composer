/* global console, process, Buffer */
// Browser proof: bounded Content-AI on a Blog Article, in the host's own
// Content editor, with the deterministic fake provider. A proposal's candidate
// is rendered by the Blog's own components, Mapping and styles before Apply is
// available; no render other than the current candidate's can approve it.
// Apply and Undo each append one revision, and a lost acknowledgement followed
// by a dev-server restart is recovered from the stored receipts without a
// duplicate. Fake replies are not model evidence.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { startBlogHost } from "./blog-host.mjs";

const port = Number(process.env.BLOG_AI_PORT ?? 4179);
// When set, a failure leaves a screenshot, a Playwright trace and the dev-server log here.
const artifacts = process.env.BLOG_PROOF_ARTIFACTS;
if (artifacts) await mkdir(artifacts, { recursive: true });
const checks = [];
const check = (name) => { checks.push(name); console.log(`ok ${checks.length} - ${name}`); };
const host = await startBlogHost({ port, assistant: { provider: "fake", permission: "apply" } });
const root = join(host.host, "cms/content/workspace-v1-initial");
const revisionsOnDisk = async () => {
  const pointer = JSON.parse(await readFile(join(root, "current.json"), "utf8"));
  const directory = join(root, "generations", String(pointer.generation));
  const files = await readdir(directory);
  const revisions = await Promise.all(files.filter((name) => name.startsWith("revision-")).map(async (name) => JSON.parse(await readFile(join(directory, name), "utf8"))));
  const entry = JSON.parse(await readFile(join(directory, "entry-article-the-quiet-hour.json"), "utf8"));
  return { revisions: revisions.sort((a, b) => a.sequence - b.sequence), receipts: files.filter((name) => name.startsWith("receipt-")).length, entry };
};
const proposalsOnDisk = async () => (await readdir(join(host.host, "cms/content-ai")).catch(() => [])).filter((name) => name.startsWith("proposal-")).length;

// A 1×1 PNG served for the candidate figure, released only when the proof says so.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
let release = () => {};
let gate = Promise.resolve();
const hold = () => { gate = new Promise((done) => { release = done; }); };

// The request reaches the server and commits; only its response is lost on the way back.
const commitThenDrop = async (route) => {
  const response = await route.fetch({ headers: { ...await route.request().allHeaders(), origin: host.origin, "sec-fetch-site": "same-origin" } });
  const body = await response.json();
  if (!body.ok) throw new Error(`The dropped request did not commit: ${JSON.stringify(body)}`);
  await route.abort("connectionreset");
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 1600 } });
// The dev server's live-reload socket is relayed, but its closing is not: restarting the server does not reload the page by itself.
await context.routeWebSocket(/.*/, (socket) => { socket.connectToServer().onClose(() => {}); });
await context.route("**/zc-slow-figure.png", async (route) => { await gate; await route.fulfill({ status: 200, contentType: "image/png", body: PNG }); });
await context.route("**/zc-missing-figure.png", (route) => route.fulfill({ status: 404, body: "" }));
if (artifacts) await context.tracing.start({ screenshots: true, snapshots: true });
const page = await context.newPage();
let failed = false;
const failures = [];
// Errors from loads cut off by the simulated crash, or while the restarted server settles its
// dependency graph, are not part of the journey; every other page error fails the proof.
let settling = false;
page.on("pageerror", (error) => { if (!settling) failures.push(`after check ${checks.length}: ${error.message}`); });
try {
  const article = (record) => `${host.origin}/content?provider=content-filesystem&model=articles&entry=${record}`;
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const saved = page.getByRole("region", { name: "Workspace", exact: true }).getByText("Saved", { exact: true });
  const panel = page.getByRole("dialog", { name: "AI proposal" });
  const status = panel.getByRole("status");
  const apply = panel.getByRole("button", { name: "Apply", exact: true });
  const undo = panel.getByRole("button", { name: "Undo this change" });
  const instruction = panel.getByRole("textbox", { name: "What should change?" });
  const rendered = panel.getByRole("group", { name: "Page with the proposal" }).frameLocator("iframe");
  const openPanel = async () => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "AI proposal" }).click();
    await expect(panel).toContainText("Changes only Title and Body.", { timeout: 30_000 });
  };
  const closePanel = () => panel.getByRole("button", { name: "Close" }).click();
  const save = async (text) => {
    await title.fill(text);
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(saved).toBeVisible({ timeout: 30_000 });
  };
  const versions = async (read) => {
    await page.getByRole("button", { name: "History", exact: true }).click();
    const history = page.getByRole("dialog", { name: "History" });
    await read(history.getByRole("listitem"));
    await history.getByRole("button", { name: "Close" }).click();
  };
  // More also offers lifecycle actions, so it can appear before AI is available.
  // Subscribe before navigation. The reload proof deliberately holds an image open.
  const withArticleReady = async (navigate) => {
    const [scope] = await Promise.all([
      page.waitForResponse((response) => {
        const request = response.request();
        if (response.url() !== `${host.origin}/__zudo_composer_content_provider` || request.headers()["x-zudo-composer-operation"] !== "content-ai-scope") return false;
        const { entry } = request.postDataJSON();
        return entry.providerId === "content-filesystem" && entry.modelId === "articles" && entry.recordId === "article-the-quiet-hour";
      }),
      navigate(),
    ]);
    const answer = await scope.json();
    expect(answer).toMatchObject({ ok: true, result: { ok: true } });
    expect(answer.result.value.length).toBeGreaterThan(0);
    // The Markdown editor takes over from its placeholder above More.
    await expect(page.getByRole("textbox", { name: /^Body\b/ })).toBeEditable({ timeout: 30_000 });
  };
  // A freshly started dev server may still be discovering the preview frame's dependencies; let it settle first.
  const restart = async () => { settling = true; await host.restart(); };
  const visit = async () => {
    settling = true;
    await page.goto(`${host.origin}/website-preview`, { waitUntil: "networkidle" });
    settling = false;
    await withArticleReady(() => page.goto(article("article-the-quiet-hour"), { waitUntil: "networkidle" }));
  };
  const RENDERING = /Showing it on its page/, READY = /Ready to review/, STALE = /The entry changed after this proposal was made/;
  const prepare = async (text, expected = READY) => {
    await instruction.fill(text);
    await panel.getByRole("button", { name: /^Ask/ }).click();
    await expect(status).toContainText(expected, { timeout: 30_000 });
    return panel.locator("[data-proposal-id]").getAttribute("data-proposal-id");
  };
  const stillDisabled = async (pattern) => {
    // Held for longer than any render takes: the gate, not timing, decides.
    for (let i = 0; i < 6; i++) { await expect(apply).toBeDisabled(); await expect(status).toContainText(pattern); await page.waitForTimeout(250); }
  };
  await visit();
  await expect(title).toHaveValue("The quiet hour", { timeout: 30_000 });
  await openPanel();
  await closePanel();
  check("the Article editor offers AI help scoped to Title and Body");

  await save("The quiet hour, saved");
  await versions(async (items) => {
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText(/^2Edited.* · Editor/u);
  });
  check("A is the published Article and B is a saved human revision");

  await openPanel();
  const first = await prepare("Plain first");
  hold();
  const second = await prepare("![Slow figure](/zc-slow-figure.png)", RENDERING);
  if (!first || !second || first === second) throw new Error("Expected two distinct proposals.");
  await stillDisabled(RENDERING);
  check("an earlier proposal's completed render cannot approve a new proposal while it renders");
  release();
  await expect(status).toContainText(READY, { timeout: 30_000 });
  await expect(apply).toBeEnabled();
  // The figure is lazy and below the visible part of the panel, so the page loads it only when it is scrolled to.
  const figure = rendered.getByRole("img", { name: "Slow figure" });
  await figure.scrollIntoViewIfNeeded();
  await expect(figure).toHaveJSProperty("complete", true);
  await expect(figure).toBeVisible();
  check("Apply stays disabled during a delayed render and becomes available only once that candidate has rendered");

  await prepare("![Broken figure](/zc-missing-figure.png)", /could not show it|Showing it on its page/);
  await expect(status).toContainText("The page could not show it, so it cannot be applied.", { timeout: 30_000 });
  await expect(apply).toBeDisabled();
  check("a failed render leaves Apply unavailable");

  hold();
  await prepare("![Slow figure](/zc-slow-figure.png)", RENDERING);
  await closePanel();
  await page.getByRole("complementary", { name: "Workspace navigation" }).getByRole("link", { name: /^Articles(?! content)/ }).click();
  await page.getByRole("region", { name: "Workspace", exact: true }).getByRole("link", { name: /Reading slowly on purpose/ }).click();
  await expect(title).toHaveValue("Reading slowly on purpose", { timeout: 30_000 });
  await page.goBack();
  await page.goBack();
  await expect(title).toHaveValue("The quiet hour, saved", { timeout: 30_000 });
  await openPanel();
  await stillDisabled(RENDERING);
  release();
  await expect(status).toContainText(READY, { timeout: 30_000 });
  check("leaving during a render discards it; the candidate renders again before Apply");

  await closePanel();
  await title.fill("The quiet hour, edited meanwhile");
  await openPanel();
  await expect(panel).toContainText("Save or cancel your changes first.");
  await expect(apply).toBeDisabled();
  await closePanel();
  hold();
  await save("The quiet hour, edited meanwhile");
  await openPanel();
  release();
  await stillDisabled(STALE);
  await closePanel();
  await versions((items) => expect(items).toHaveCount(3));
  check("unsaved text blocks a proposal, and saving it makes the proposal stale: its late render approves nothing");

  await openPanel();
  const before = await revisionsOnDisk();
  const proposalId = await prepare("A gentler opening");
  await expect(rendered.getByRole("heading", { name: "Revision note" })).toBeVisible();
  await expect(rendered.getByText("The quiet hour, edited meanwhile — A gentler opening").first()).toBeVisible();
  const changes = panel.getByRole("table", { name: "Proposed changes" });
  await expect(changes.getByRole("row", { name: /^Title/ })).toContainText("The quiet hour, edited meanwhile — A gentler opening");
  const reviewedBody = await panel.locator("[data-candidate-field] pre").nth(1).textContent();
  if (!reviewedBody?.includes("## Revision note")) throw new Error("The raw candidate text is not shown.");
  const after = await revisionsOnDisk();
  if (after.revisions.length !== before.revisions.length || JSON.stringify(after.entry.values) !== JSON.stringify(before.entry.values)) throw new Error("Preparing or rendering wrote Content.");
  await expect(title).toHaveValue("The quiet hour, edited meanwhile");
  check("C's Markdown renders as a visible heading through the Blog's own components, beside the diff and raw text, and nothing is written");

  // Step 5–7: the Apply commits but its acknowledgement is lost, then the server restarts.
  await page.route("**/__zudo_composer_content_provider", async (route) => {
    if (route.request().headers()["x-zudo-composer-operation"] !== "content-ai-apply") return route.fallback();
    await commitThenDrop(route);
  });
  await apply.click();
  await expect(panel.getByRole("alert")).toBeVisible({ timeout: 30_000 });
  await page.unroute("**/__zudo_composer_content_provider");
  const committed = await revisionsOnDisk();
  if (committed.revisions.length !== before.revisions.length + 1) throw new Error("The lost-acknowledgement Apply did not commit exactly once.");
  await restart();
  check("an Apply whose acknowledgement was lost committed once before the restart");

  await visit();
  await expect(title).toHaveValue("The quiet hour, edited meanwhile — A gentler opening", { timeout: 60_000 });
  await openPanel();
  await expect(status).toContainText("Applied as a new version. It had already been saved.", { timeout: 30_000 });
  if (await panel.locator("[data-proposal-id]").getAttribute("data-proposal-id") !== proposalId) throw new Error("The reload restored another proposal.");
  const recovered = await revisionsOnDisk();
  if (recovered.revisions.length !== committed.revisions.length) throw new Error("Recovery wrote another revision.");
  const head = recovered.revisions.at(-1);
  if (head.source !== "content-ai" || head.values["articles-body"] !== reviewedBody) throw new Error("The applied values differ from the reviewed candidate.");
  await closePanel();
  await versions((items) => expect(items.nth(0)).toContainText(/^4Edited.* · AI proposal/u));
  check("after restart and reload the browser shows the committed Apply, applied values equal the reviewed values, and no revision was added");

  // Step 9–10: Undo, lose its acknowledgement, retry, then restart. A restarted dev server issues a new
  // request capability, so an open page reloads before it can reach it (Vite reloads it by itself).
  await page.route("**/__zudo_composer_content_provider", async (route) => {
    if (route.request().headers()["x-zudo-composer-operation"] !== "content-ai-undo") return route.fallback();
    await commitThenDrop(route);
  });
  await openPanel();
  await undo.click();
  await expect(panel.getByRole("alert")).toBeVisible({ timeout: 30_000 });
  await page.unroute("**/__zudo_composer_content_provider");
  const undone = await revisionsOnDisk();
  if (undone.revisions.length !== recovered.revisions.length + 1) throw new Error("The lost-acknowledgement Undo did not commit exactly once.");
  await undo.click();
  await expect(status).toContainText("Undone. The earlier text was already back as a new version.", { timeout: 60_000 });
  await expect(title).toHaveValue("The quiet hour, edited meanwhile", { timeout: 30_000 });
  if ((await revisionsOnDisk()).revisions.length !== undone.revisions.length) throw new Error("The retried Undo wrote another revision.");
  check("an Undo whose acknowledgement was lost is recovered by the retry under the same key, without a duplicate");

  await host.drawOwnPages();
  await restart();
  await visit();
  await expect(title).toHaveValue("The quiet hour, edited meanwhile", { timeout: 60_000 });
  await openPanel();
  await expect(status).toContainText("Undone. The earlier text was already back as a new version.", { timeout: 60_000 });
  if ((await revisionsOnDisk()).revisions.length !== undone.revisions.length) throw new Error("Reading the Undo after a restart wrote a revision.");
  check("after a restart and reload the undone proposal is read back from the receipts, with no model call and no write");

  await prepare("![Slow figure](/zc-slow-figure.png)");
  hold();
  await withArticleReady(() => page.reload());
  await expect(title).toHaveValue("The quiet hour, edited meanwhile", { timeout: 30_000 });
  await openPanel();
  await stillDisabled(RENDERING);
  release();
  await expect(status).toContainText(READY, { timeout: 30_000 });
  await panel.getByRole("button", { name: "Discard" }).click();
  check("on a site that draws its own pages too, an unapplied proposal needs a fresh render after a reload before Apply");

  await instruction.fill("Please refuse this one");
  await panel.getByRole("button", { name: /^Ask/ }).click();
  await expect(panel.getByRole("alert")).toContainText("Declined:", { timeout: 30_000 });
  check("a provider refusal is shown as a refusal and writes nothing");

  const { revisions, receipts } = await revisionsOnDisk();
  const shape = revisions.map((revision) => [revision.operation.kind, revision.source]);
  const expected = [["initial", "existing-content"], ["set-fields", "content-editor"], ["set-fields", "content-editor"], ["set-fields", "content-ai"], ["restore-revision", "content-ai"]];
  if (JSON.stringify(shape) !== JSON.stringify(expected)) throw new Error(`Unexpected history on disk: ${JSON.stringify(shape)}`);
  if (receipts !== 4) throw new Error(`Expected a receipt for each save, the Apply and the Undo, found ${receipts}.`);
  if (await proposalsOnDisk() !== 6) throw new Error("Prepared proposals were not stored durably.");
  check("the host's own Content files hold exactly the expected revisions, one receipt for each, and every prepared proposal");
  if (failures.length) throw new Error(`Page errors: ${failures.join("; ")}`);
  check("no page errors");
  console.log(`Blog Content-AI proof: ${checks.length}/${checks.length} checks passed`);
} catch (error) {
  failed = true;
  console.error(host.output().slice(-4000));
  if (artifacts) {
    await page.screenshot({ path: join(artifacts, "content-ai-failure.png"), fullPage: true }).catch(() => {});
    await writeFile(join(artifacts, "content-ai-server.log"), host.output());
  }
  throw error;
} finally {
  if (artifacts) await context.tracing.stop(failed ? { path: join(artifacts, "content-ai-trace.zip") } : {}).catch(() => {});
  await browser.close();
  await host.stop();
}
