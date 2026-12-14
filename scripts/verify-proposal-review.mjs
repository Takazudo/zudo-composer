// Synthetic only. No user workspace, editor token, network service or provider.
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proposals } from "../server/mcp/proposals.mjs";
import { humanReview } from "../server/mcp/review.mjs";
import { editorReview } from "../server/mcp/editor-review.mjs";

const root = await mkdtemp(join(tmpdir(), "composer-review-proof-"));
const store = proposals(root, { principal: "agent", workspaceId: "studio", grantId: "local", permissionRevision: "one" }, () => true);
let editor = "synthetic-editor";
let revision = "one";
let applied = 0;
const service = humanReview(store, {
  editor: () => editor, revision: () => revision, receipt: () => null,
  apply(body) {
    expect(body.review.actor).toBe("synthetic-editor");
    applied++;
    return { operationKey: body.review.operationKey, status: "applied" };
  },
});
const route = editorReview(async () => service);
const server = createServer((req, res) => route(req, res, () => res.writeHead(404).end()));
const overlay = { title: "<script>unsafe</script>", changes: { title: { diff: { fieldId: "title", before: "Original", after: "Updated" } } } };
function stage(operationKey) {
  return store.stage("composer_draft_open", { operationKey, baseRevision: "one" }, "one", () => ({ overlay })).draftId;
}
let browser;
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const accept = page.getByRole("button", { name: "Accept proposal" });
  const reject = page.getByRole("button", { name: "Reject proposal" });
  const id = stage("accept-test");
  const url = origin + "/review/" + id;
  await page.goto(url);
  await expect(page.getByText(overlay.title)).toBeVisible();
  await expect(page.locator("script")).toHaveCount(0);
  await expect(page.locator("pre")).toContainText("Original");
  await expect(page.locator("pre")).toContainText("Updated");
  expect(applied).toBe(0);
  const forged = await page.request.post(url, { form: { generation: "0", decision: "accept" } });
  expect(forged.status()).toBe(403);
  store.stage("composer_draft_patch", { draftId: id, operationKey: "patch-test", expectedGeneration: 0 }, "one", () => ({ overlay }));
  await accept.click();
  await expect(page.locator("body")).toContainText("Review unavailable");
  await page.goto(url);
  editor = null;
  await accept.click();
  await expect(page.locator("body")).toContainText("Review unavailable");
  editor = "synthetic-editor";
  expect(applied).toBe(0);
  await page.goto(url);
  await accept.click();
  await expect(page.getByRole("status")).toHaveText("accepted");
  await page.reload();
  await expect(accept).toHaveCount(0);
  const other = stage("reject-test");
  revision = "two";
  await page.goto(origin + "/review/" + other);
  await expect(accept).toBeDisabled();
  await reject.click();
  await expect(page.getByRole("status")).toHaveText("closed");
  expect(applied).toBe(1);
  console.log("Synthetic browser review passed: isolated GET, origin, stale generation, revoked editor, acceptance, refresh and stale rejection.");
} finally {
  await browser?.close();
  server.close();
  store.close();
  await rm(root, { recursive: true });
}
