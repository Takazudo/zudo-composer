/* global Request, URLSearchParams */
// Disposable real D1 bindings. The page route sends only synthetic same-origin requests to the packaged Node handlers.
// Run separately from the console lane. No browser profile, login code, cookie, CSRF token or response body is retained.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "@playwright/test";
import { Miniflare } from "miniflare";
import { applyTeamsMigrations, invite, issueLoginCode, redeemCode, resolveIdentity } from "zudo-composer/hosted-teams";
import { createMemoryMailSink } from "zudo-composer/hosted-teams/testing";
import { createTeamsConsole } from "zudo-composer/hosted-teams/console";
import { createOAuthServer } from "zudo-composer/hosted-teams/oauth";
import { createHostedContentConformanceSeed } from "zudo-composer/hosted-content/testing";
import {
  AUTHORING_LEDGER_SCHEMA, contentRecordsFromHostedProvider, createD1AuthoringLedger,
  createD1HostedAuthoringStore, createHostedAuthoringMcpSession, createHostedAuthoringReviewHandler, existingAuthoringWorkspace,
} from "zudo-composer/hosted-authoring/server";

const issuer = "https://cms.test", projectId = "sample";
const target = { issuer, projectId, workspaceId: "editor", environment: "Staging", resource: issuer + "/mcp/authoring" };
const bootstrapProject = { id: projectId, name: "Workshop" };
// Pin the expected consent choices independently of the package's role table.
const memberScopes = ["mcp:read", "mcp:propose", "mcp:edit", "mcp:bulk", "mcp:lifecycle", "mcp:assets"];
const adminScopes = [...memberScopes, "mcp:publish", "mcp:audit"];
const client = { id: "demo-author", project: projectId, redirect: "https://client.example.test/oauth/callback", resource: "/mcp/authoring", scopes: adminScopes };
const dir = resolve(process.argv[2] ?? ".artifacts/hosted-authoring-review");
const stylesheet = await readFile(new URL(import.meta.resolve("zudo-composer/hosted-teams/console.css")), "utf8");
await mkdir(dir, { recursive: true });
const resourcePersistencePath = await mkdtemp(join(tmpdir(), "authoring-browser-"));
const runtime = new Miniflare({
  resourcePersistencePath,
  workers: [{ config: { name: "authoring-browser", compatibilityDate: "2026-10-01",
    manifest: { mainModule: "empty.mjs", modules: { "empty.mjs": { type: "esm", contents: "export default {fetch(){return new Response(null,{status:404})}}" } } },
    env: { DB: { type: "d1", id: "teams" }, WORKSPACE: { type: "d1", id: "workspace" }, LEDGER: { type: "d1", id: "ledger" } } } }],
});
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
const metrics = [];
try {
  const mail = createMemoryMailSink();
  const env = { DB: await runtime.getD1Database("DB"), MAIL: mail.binding, AUTH_ORIGIN: issuer, AUTH_SECRET: "synthetic-browser-0123456789abcdefghijkl",
    BOOTSTRAP_EMAIL: "owner@cms.test", APP_CLIENTS: JSON.stringify([client]) };
  await applyTeamsMigrations(env.DB);
  async function signIn(email) {
    await issueLoginCode(env, email, { bootstrapProject });
    const { cookie } = await redeemCode(env, mail.latestCode(email));
    const headers = { cookie: cookie.split(";")[0] };
    return { headers, user: (await resolveIdentity(new Request(issuer, { headers }), env)).userId };
  }
  const owner = await signIn(env.BOOTSTRAP_EMAIL);
  await invite(env, owner.user, projectId, "member@cms.test");
  const member = await signIn("member@cms.test");
  const db = await runtime.getD1Database("LEDGER");
  await db.prepare(AUTHORING_LEDGER_SCHEMA).run();
  const ledger = createD1AuthoringLedger(db);
  const store = createD1HostedAuthoringStore(await runtime.getD1Database("WORKSPACE"), { domains: ["content"] });
  const provider = createHostedContentConformanceSeed().baselineProviders[0];
  for (let i = 0; i < 194; i++) provider.entries.push({ ...provider.entries[1], id: "faq-" + i });
  await store.initialize(async () => ({ content: await contentRecordsFromHostedProvider(provider) }));
  const grant = { ...target, kind: "app", userId: member.user, clientId: client.id, grantId: "synthetic", role: "member", scopes: memberScopes };
  const options = { target, ledger, reviewOrigin: issuer, reviewerAllowed: async id => id === owner.user, workspace: existingAuthoringWorkspace(store, "editor"), authorize: async () => grant,
    policy: async () => ({ revision: "v1", scopes: adminScopes, model: () => true, entry: () => true, field: () => true, path: () => true }),
    published: async () => null, usage: async () => ({ complete: true, paths: [] }) };
  const mcp = createHostedAuthoringMcpSession(options);
  const source = (await mcp.call("composer_guide", {})).data.source;
  const operations = Array.from({ length: 194 }, (_, i) => ({ kind: "set-fields", modelId: "faq", recordId: "faq-" + i,
    generation: 1, values: { question: i === 0 ? "Long title " + "x".repeat(180) : "Question " + i } }));
  for (const locale of ["en", "ja"]) {
    const { data: plan } = await mcp.call("composer_content_plan", { source, selection: { kind: "operations", operations } });
    let path = "/projects/sample/mcp/reviews/" + plan.operationId;
    const consoleApp = createTeamsConsole({ locale, stylesheet, bootstrapProject });
    const oauth = createOAuthServer({ ...consoleApp.oauthPages, resources: [{ path: client.resource, projectId, authoringEnvironment: "Staging", scopes: client.scopes }] });
    const review = createHostedAuthoringReviewHandler({ ...options, console: consoleApp, current: async () => grant, permits: async actor => actor.userId === owner.user });
    const page = await browser.newPage();
    let identity = owner;
    let sample;
    await page.route("**/*", async route => {
      const r = route.request(), u = new URL(r.url());
      if (u.origin !== issuer) return route.abort();
      const request = new Request(u, { method: r.method(), headers: { ...r.headers(), ...identity.headers }, body: r.postData() });
      const response = sample && u.pathname === path ? await consoleApp.reviewPage(request, env, sample)
        : await oauth.handle(request, env) ?? await review(request, env) ?? await consoleApp.fetch(request, env);
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    });
    async function inspect(name, url, status = 200) {
      assert.equal((await page.goto(issuer + url)).status(), status);
      for (const theme of ["light", "dark"]) for (const width of [390, 600, 601, 859, 860, 1440]) {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        const tag = [locale, name, theme, width].join("-");
        const measures = await page.evaluate(() => {
          const el = document.querySelector(".zc-button") ?? document.body;
          const css = window.getComputedStyle(el);
          return { width: document.documentElement.scrollWidth, client: window.innerWidth, box: el === document.body ? null : el.getBoundingClientRect().height,
            font: css.fontFamily, size: css.fontSize, color: css.color, bg: css.getPropertyValue("--color-bg"), gutter: css.getPropertyValue("--zc-gutter"),
            control: css.getPropertyValue("--control-h"), checked: document.querySelectorAll("input:checked").length, focus: document.activeElement.tagName,
            clipped: [...document.querySelectorAll("button,pre,article,label")].some(node => node.scrollWidth > node.clientWidth + 1) };
        });
        metrics.push({ tag, ...measures });
        assert.equal(measures.width, measures.client, tag);
        assert.equal(measures.checked, 0, tag);
        if (measures.box !== null) assert.ok(measures.box >= 36, tag);
        assert.ok(measures.gutter && measures.control && measures.bg && measures.font.includes("system-ui") && !measures.clipped, tag);
        await page.screenshot({ path: join(dir, tag + ".png") });
      }
    }
    const consent = "/oauth/authorize?" + new URLSearchParams({ redirect_uri: client.redirect, client_id: client.id, response_type: "code",
      resource: target.resource, state: "proof", code_challenge_method: "S256", code_challenge: "a".repeat(43) });
    await inspect("read-only", consent);
    const offeredScopes = () => page.locator('[name="scope"]').evaluateAll(inputs => inputs.map(input => input.value));
    assert.deepEqual(await offeredScopes(), ["mcp:read"]);
    for (const who of [member, owner]) {
      identity = who;
      await inspect(who === owner ? "admin" : "member", consent + "&scope=" + encodeURIComponent(client.scopes.join(" ")));
      assert.deepEqual(await offeredScopes(), who === owner ? adminScopes : memberScopes);
      const box = page.locator('[name="scope"]').first();
      await box.focus();
      await page.keyboard.press("Space");
      assert.ok(await box.isChecked());
    }
    await inspect("apps", "/settings/apps");
    await inspect("review", path);
    await page.locator('a[href*="offset=25"]').click();
    await page.waitForSelector("h1:focus");
    assert.ok((await page.locator("body").innerText()).includes("26–50 / 194"));
    await page.locator('button[value="reject"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector("h1:focus");
    assert.ok((await page.locator("body").innerText()).includes(locale === "ja" ? "拒否済み" : "rejected"));
    await inspect("rejected", path);
    identity = member;
    await inspect("denied", path, 403);
    assert.ok(!(await page.locator("body").innerText()).includes(plan.digest));
    assert.equal(await page.locator('[name="decision"]').count(), 0);
    identity = owner;
    // The renderer can also be exercised without changing the review ledger or waiting for a real expiry.
    for (const state of ["expired", "stale", "applying", "succeeded", "unknown", "reconciliation-needed", "empty"]) {
      sample = { projectId, href: path, kind: "publish", state, digest: plan.digest, client: client.id, environment: target.environment,
        destination: "cms", counts: state === "empty" ? { changed: 0 } : plan.counts, offset: 0, total: state === "empty" ? 0 : 194,
        rows: state === "empty" ? [] : plan.diff.items, csrf: null };
      await inspect(state, path);
      assert.equal(await page.locator('[name="decision"]').count(), 0);
    }
    if (locale === "ja") {
      sample = undefined;
      const { data: approved } = await mcp.call("composer_content_plan", { source, selection: { kind: "operations", operations } });
      path = "/projects/sample/mcp/reviews/" + approved.operationId;
      await page.goto(issuer + path);
      await page.locator('button[value="approve"]').click();
      await page.getByText("承認済み", { exact: true }).waitFor();
      const args = { operationId: approved.operationId, digest: approved.digest, idempotencyKey: "fixture-194" };
      const result = await mcp.call("composer_content_apply", args);
      assert.equal(result.data?.outcome, "saved", JSON.stringify(result.error));
      assert.deepEqual(await mcp.call("composer_content_apply", args), result);
      assert.equal((await store.head("content")).generation, 1);
      await page.reload();
      await page.getByText("完了", { exact: true }).waitFor();
    }
    await page.close();
  }
  await writeFile(join(dir, "metrics.json"), JSON.stringify(metrics, null, 2));
  console.log(metrics.length, "synthetic console renders passed");
} finally {
  await browser.close();
  await runtime.dispose();
  await rm(resourcePersistencePath, { recursive: true });
}
