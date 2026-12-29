/* global console, process, URL */
// Browser proof: an ordinary Article workflow in the Blog host's own Content
// editor, against a disposable copy of the host served by `zudo-composer dev`.
// Edit, save, history, compare, restore, reload; then the bytes on disk, a save
// from another browser and a save whose answer never arrives.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { startBlogHost } from "./blog-host.mjs";

const port = Number(process.env.BLOG_HISTORY_PORT ?? 4179);
// When set, a failure leaves a screenshot, a Playwright trace and the dev-server log here.
const artifacts = process.env.BLOG_PROOF_ARTIFACTS;
if (artifacts) await mkdir(artifacts, { recursive: true });
const checks = [];
const check = (name) => { checks.push(name); console.log(`ok ${checks.length} - ${name}`); };
const host = await startBlogHost({ port });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
if (artifacts) await context.tracing.start({ screenshots: true, snapshots: true });
const page = await context.newPage();
let failed = false;
try {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  const entry = `${host.origin}/content?provider=content-filesystem&model=articles&entry=article-the-quiet-hour`;
  const editor = (tab) => ({
    title: tab.getByRole("textbox", { name: "Title", exact: true }),
    state: (text) => tab.getByRole("region", { name: "Workspace", exact: true }).getByText(text, { exact: true }),
    save: () => tab.getByRole("button", { name: "Save draft" }).click(),
    versions: tab.getByRole("dialog", { name: "History" }).getByRole("listitem"),
    async history(read) {
      await tab.getByRole("button", { name: "History", exact: true }).click();
      const dialog = tab.getByRole("dialog", { name: "History" });
      await read(dialog);
      await dialog.getByRole("button", { name: "Close" }).click();
    },
  });
  const { title, state, save, versions, history } = editor(page);
  await page.goto(entry);
  await expect(title).toHaveValue("The quiet hour", { timeout: 120_000 });
  await history(async (dialog) => { await expect(dialog.getByRole("status")).toHaveText("No saved versions yet. The first save starts the history."); });
  check("an existing Blog Article opens with no history and nothing rewritten");

  const root = join(host.host, "cms/content/workspace-v1-initial");
  const stored = async () => {
    const { generation } = JSON.parse(await readFile(join(root, "current.json"), "utf8"));
    const directory = join(root, "generations", String(generation));
    const files = await readdir(directory);
    const read = (kind) => Promise.all(files.filter((name) => name.startsWith(`${kind}-`)).map((name) => readFile(join(directory, name), "utf8")));
    return { generation, revisions: (await read("revision")).map((text) => JSON.parse(text)).sort((a, b) => a.sequence - b.sequence), receipts: await read("receipt") };
  };

  const untouched = (await stored()).generation;
  await title.fill("The quiet hour, revisited");
  await expect(state("Unsaved")).toBeVisible();
  // Longer than the pause after which the editor once saved by itself.
  await page.waitForTimeout(1_500);
  if ((await stored()).generation !== untouched) throw new Error("Typing wrote to the project.");
  await save();
  await expect(state("Draft saved")).toBeVisible({ timeout: 30_000 });
  check("typing writes nothing; Save draft writes once");

  await history(async (dialog) => {
    await expect(versions).toHaveCount(2);
    await expect(versions.nth(0)).toContainText(/^2Edited.* · Editor/u);
    await expect(versions.nth(0)).toContainText("Current");
    await expect(versions.nth(1)).toContainText(/^1Before history began.* · Project/u);
    await dialog.getByRole("button", { name: "Compare version 1" }).click();
    await expect(versions.nth(1).getByRole("row", { name: /^Title/u }).getByRole("cell")).toHaveText(["The quiet hour", "The quiet hour, revisited"]);
    await dialog.getByRole("button", { name: "Restore version 1" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Version 1 is restored as a new version.", { timeout: 30_000 });
    await expect(versions).toHaveCount(3);
    await expect(versions.nth(0)).toContainText(/^3Restored.* · Editor/u);
  });
  await expect(title).toHaveValue("The quiet hour");
  check("the first save records the values from before it, compare shows the difference, and restore adds a version");

  await page.reload();
  await expect(title).toHaveValue("The quiet hour", { timeout: 30_000 });
  await history(async () => { await expect(versions).toHaveCount(3); });
  check("values and history persist across a reload");

  const { revisions, receipts } = await stored();
  if (JSON.stringify(revisions.map((revision) => [revision.sequence, revision.operation.kind, revision.source, revision.actor?.id ?? null, revision.values["articles-title"]]))
    !== JSON.stringify([[1, "initial", "existing-content", null, "The quiet hour"], [2, "set-fields", "content-editor", "local-owner", "The quiet hour, revisited"], [3, "restore-revision", "content-editor", "local-owner", "The quiet hour"]])) {
    throw new Error(`Unexpected history on disk: ${JSON.stringify(revisions)}`);
  }
  if (revisions[2].restoredFrom !== revisions[0].id) throw new Error("The restore does not name its source revision.");
  // Every save is a keyed operation, so the edit and the restore each leave one receipt.
  const keys = [revisions[1].operation.key, revisions[2].operation.key];
  if (receipts.length !== 2 || !keys.every((key) => receipts.some((receipt) => receipt.includes(key)))) {
    throw new Error(`Expected one receipt each for ${keys.join(" and ")}, found ${receipts.length}.`);
  }
  check("the host's own Content files hold the three revisions and their edit and restore receipts");

  // Another person's browser: the two share nothing but the project.
  const elsewhere = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const otherPage = await elsewhere.newPage();
  otherPage.on("pageerror", (error) => failures.push(error.message));
  const other = editor(otherPage);
  await otherPage.goto(entry);
  await expect(other.title).toHaveValue("The quiet hour", { timeout: 30_000 });
  await other.title.fill("Typed in the second browser");
  await title.fill("Saved in the first browser");
  await save();
  await expect(state("Draft saved")).toBeVisible({ timeout: 30_000 });
  await other.save();
  const clash = otherPage.getByRole("dialog", { name: "Changed in two places" });
  await expect(clash.getByRole("radio", { name: "Your text Typed in the second browser" })).toBeChecked({ timeout: 30_000 });
  await expect(clash.getByRole("radio", { name: "Saved elsewhere Saved in the first browser" })).toBeVisible();
  await clash.getByRole("button", { name: "Keep editing" }).click();
  await expect(other.title).toHaveValue("Typed in the second browser");
  if ((await stored()).revisions.length !== 4) throw new Error("The refused save wrote a revision.");
  check("a field saved elsewhere since asks which text to keep, and the typed one stays");

  await other.save();
  await clash.getByRole("radio", { name: "Your text Typed in the second browser" }).check();
  await clash.getByRole("button", { name: "Save draft" }).click();
  await expect(other.state("Draft saved")).toBeVisible({ timeout: 30_000 });
  await elsewhere.close();
  await expect(title).toHaveValue("Typed in the second browser", { timeout: 30_000 });
  check("the kept text is saved over the other one, and the first browser shows it");

  // A committed save whose answer is lost is found again by its operation key instead of being written twice.
  let saves = 0;
  await page.route(`${host.origin}/**`, async (route) => {
    const request = route.request();
    if (request.headers()["x-zudo-composer-operation"] !== "editorial-save" || saves++) return route.continue();
    // route.fetch() re-issues the request outside the page, so it restates the same-origin headers the dev server requires.
    const response = await route.fetch({ headers: { ...(await request.allHeaders()), origin: host.origin, "sec-fetch-site": "same-origin" } });
    if (response.status() !== 200) throw new Error(`The withheld save did not commit: ${response.status()}`);
    await route.abort("failed");
  });
  await title.fill("Saved before the answer was lost");
  await save();
  await expect(state("Draft saved")).toBeVisible({ timeout: 30_000 });
  await page.unroute(`${host.origin}/**`);
  await page.reload();
  await expect(title).toHaveValue("Saved before the answer was lost", { timeout: 30_000 });
  const after = await stored();
  if (saves !== 1 || after.revisions.length !== 6 || after.receipts.length !== 5) {
    throw new Error(`Expected one save request, six revisions and five receipts; saw ${saves}, ${after.revisions.length} and ${after.receipts.length}.`);
  }
  check("a save whose answer is lost is written once: one revision and one receipt for the operation");
  // A refresh starts after creation of the blank record but reaches the page
  // only after the field write and its receipt lookup have both lost replies.
  await page.goto(`${host.origin}/content`);
  await page.getByRole("button", { name: "Add entry" }).first().click();
  const intro = page.locator("#content-entry-articles-intro");
  await intro.fill("Pending");
  const id = new URL(page.url()).searchParams.get("entry");
  const endpoint = `${host.origin}/__zudo_composer_content_provider`;
  const send = Promise.withResolvers(), deliver = Promise.withResolvers();
  let blank = false, lost = false, delivered = false, writes = 0;
  await page.route(endpoint, async (route) => {
    const request = route.request(), operation = request.headers()["x-zudo-composer-operation"];
    const fetch = () => route.fetch({ headers: { ...request.headers(), origin: host.origin, "sec-fetch-site": "same-origin" } });
    if (operation === "editorial-save") {
      writes++;
      await send.promise;
      const response = await fetch();
      expect((await response.json()).ok).toBe(true);
      return route.abort("failed");
    }
    if (operation === "editorial-operation") {
      lost = true;
      return route.abort("failed");
    }
    if (operation === "read-all" && !blank) {
      const response = await fetch();
      const record = (await response.json()).result.entries.find((item) => item.id === id);
      if (record && Object.keys(record.values).length === 0) {
        blank = true;
        await deliver.promise;
        await route.fulfill({ response });
        delivered = true;
        return;
      }
      return route.fulfill({ response });
    }
    return route.continue();
  });
  try {
    await save();
    await expect.poll(() => writes, { timeout: 30_000 }).toBe(1);
    await intro.fill("");
    await expect.poll(() => blank, { timeout: 30_000 }).toBe(true);
    send.resolve();
    await expect.poll(() => lost, { timeout: 30_000 }).toBe(true);
    await expect(state("Unsaved")).toBeVisible();
    deliver.resolve();
    await expect.poll(() => delivered).toBe(true);
    await page.reload();
    await expect(intro).toHaveValue("", { timeout: 30_000 });
    await expect(state("Unsaved")).toBeVisible();
    expect(writes).toBe(1);
    check("a late blank refresh cannot erase a clear made during an unanswered first save");
  } finally {
    send.resolve();
    deliver.resolve();
    await page.unroute(endpoint);
  }
  // Persist a deliberate reversion even if the tab is reloaded after the
  // commit but before either the answer or a receipt can reach the editor.
  await intro.fill("A");
  await save();
  await expect(state("Draft saved")).toBeVisible({ timeout: 30_000 });
  const commit = Promise.withResolvers(), reply = Promise.withResolvers();
  let committed = false, pending = 0;
  await page.route(endpoint, async (route) => {
    const request = route.request();
    if (request.headers()["x-zudo-composer-operation"] !== "editorial-save") return route.continue();
    pending++;
    await commit.promise;
    const response = await route.fetch({ headers: { ...request.headers(), origin: host.origin, "sec-fetch-site": "same-origin" } });
    expect((await response.json()).ok).toBe(true);
    committed = true;
    await reply.promise;
    await route.abort("failed").catch(() => {}); // Reload already cancelled the request.
  });
  try {
    await intro.fill("B");
    await save();
    await expect.poll(() => pending, { timeout: 30_000 }).toBe(1);
    await intro.fill("A");
    commit.resolve();
    await expect.poll(() => committed, { timeout: 30_000 }).toBe(true);
    await expect(state("Saving…")).toBeVisible();
    await page.reload();
    await expect(intro).toHaveValue("A", { timeout: 30_000 });
    await expect(state("Unsaved")).toBeVisible();
    expect(pending).toBe(1);
    check("a reversion survives a reload before the committed save replies");
  } finally {
    commit.resolve();
    reply.resolve();
    await page.unroute(endpoint);
  }
  // Hold the original request across reload. Only dispatch it once, after
  // checking that a read of the unchanged record cannot erase the later edit.
  for (const scenario of ["missing receipt", "clear after reload", "revert after reload"]) {
    await page.goto(`${host.origin}/content`);
    await page.getByRole("button", { name: "Add entry" }).first().click();
    const original = scenario === "revert after reload" ? "A" : "";
    if (original) {
      await intro.fill(original);
      await save();
      await expect(state("Draft saved")).toBeVisible({ timeout: 30_000 });
    }
    await intro.fill("Delayed");
    const drop = Promise.withResolvers();
    let delayed, missing = false, requests = 0;
    await page.route(endpoint, async (route) => {
      const request = route.request(), operation = request.headers()["x-zudo-composer-operation"];
      if (operation === "editorial-save") {
        requests++;
        delayed = { headers: { ...(await request.allHeaders()), origin: host.origin, "sec-fetch-site": "same-origin" }, data: request.postDataBuffer() };
        await drop.promise;
        return route.abort("failed").catch(() => {}); // Reload may have cancelled this request.
      }
      if (operation === "editorial-operation") {
        await route.fulfill({ json: { ok: true, result: { ok: true, value: null } } });
        missing = true;
        return;
      }
      return route.continue();
    });
    try {
      await save();
      await expect.poll(() => Boolean(delayed), { timeout: 30_000 }).toBe(true);
      if (scenario === "missing receipt") {
        await intro.fill("");
        drop.resolve();
        await expect.poll(() => missing, { timeout: 30_000 }).toBe(true);
        await expect(state("Unsaved")).toBeVisible();
        await page.reload();
        await expect(intro).toHaveValue("", { timeout: 30_000 });
        await expect(state("Unsaved")).toBeVisible();
      } else {
        await expect(state("Saving…")).toBeVisible();
        await page.reload();
        await expect(intro).toHaveValue("Delayed", { timeout: 30_000 });
        await expect(state("Unconfirmed")).toBeVisible();
        await page.keyboard.press("Control+s");
        await intro.fill(original);
        await expect(state("Unsaved")).toBeVisible();
        await save();
        await expect(state("Unconfirmed")).toBeVisible({ timeout: 30_000 });
      }
      const response = await page.request.post(endpoint, delayed);
      expect((await response.json()).ok).toBe(true);
      await page.reload();
      await expect(intro).toHaveValue(original, { timeout: 30_000 });
      await expect(state("Unsaved")).toBeVisible();
      expect(requests).toBe(1);
      check(`pre-commit reload keeps the later edit (${scenario})`);
    } finally {
      drop.resolve();
      await page.unroute(endpoint);
    }
  }
  if (failures.length) throw new Error(`Page errors: ${failures.join("; ")}`);
  check("no page errors");
  console.log(`Blog Content history proof: ${checks.length}/${checks.length} checks passed`);
} catch (error) {
  failed = true;
  console.error(host.output().slice(-4000));
  if (artifacts) {
    await page.screenshot({ path: join(artifacts, "content-history-failure.png"), fullPage: true }).catch(() => {});
    await writeFile(join(artifacts, "content-history-server.log"), host.output());
  }
  throw error;
} finally {
  if (artifacts) await context.tracing.stop(failed ? { path: join(artifacts, "content-history-trace.zip") } : {}).catch(() => {});
  await browser.close();
  await host.stop();
}
