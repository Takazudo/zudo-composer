/* global Request, URLSearchParams */
// Disposable real D1 bindings. The page route sends only synthetic same-origin requests to the packaged Node handlers.
// Run separately from the console lane. No browser profile, login code, cookie, CSRF token or response body is retained.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "@playwright/test";
import { buildComparison, screenTime, widths } from "./publish-comparison.mjs";
import { Miniflare } from "miniflare";
import { applyTeamsMigrations, invite, issueLoginCode, redeemCode, resolveIdentity } from "zudo-composer/hosted-teams";
import { createMemoryMailSink } from "zudo-composer/hosted-teams/testing";
import { createTeamsConsole } from "zudo-composer/hosted-teams/console";
import { createOAuthServer, resolveBearer } from "zudo-composer/hosted-teams/oauth";
import { COMPOSER_PUBLISH_ACTOR } from "zudo-composer/hosted-content";
import { createD1HostedStorage, initializeD1Database } from "zudo-composer/hosted-content/d1";
import { createHostedContentConformanceSeed } from "zudo-composer/hosted-content/testing";
import {
  AUTHORING_LEDGER_SCHEMA, WORKSPACE_CONTENT_PROVIDER_ID, contentRecordsFromHostedProvider, createD1AuthoringLedger,
  hostedProviderFromContentRecords, recordDigest,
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
const locales = ["en", "ja"];
const runtime = new Miniflare({
  resourcePersistencePath,
  workers: [{ config: { name: "authoring-browser", compatibilityDate: "2026-10-01",
    manifest: { mainModule: "empty.mjs", modules: { "empty.mjs": { type: "esm", contents: "export default {fetch(){return new Response(null,{status:404})}}" } } },
    env: { DB: { type: "d1", id: "teams" },
      ...Object.fromEntries(locales.flatMap(locale => ["WORKSPACE", "CMS", "LEDGER"].map(name =>
        [name + "_" + locale, { type: "d1", id: name.toLowerCase() + "-" + locale }]))) } } }],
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
  // Exercise the local public client flow. Neither callback URLs nor tokens enter browser artifacts.
  async function connect(oauth, who, scopes) {
    const verifier = randomBytes(48).toString("base64url");
    const state = randomUUID();
    const query = new URLSearchParams({ response_type: "code", client_id: client.id, redirect_uri: client.redirect,
      scope: scopes.join(" "), resource: target.resource, state, code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url") });
    const choice = new URLSearchParams({ decision: "allow" });
    for (const scope of scopes) choice.append("scope", scope);
    const consent = await oauth.handle(new Request(issuer + "/oauth/authorize?" + query,
      { method: "POST", headers: { ...who.headers, origin: issuer }, body: choice }), env);
    assert.equal(consent.status, 303);
    const callback = new URL(consent.headers.get("location"));
    assert.equal(callback.origin + callback.pathname, client.redirect);
    assert.equal(callback.searchParams.get("state"), state);
    assert.equal(callback.searchParams.get("iss"), issuer);
    const exchange = await oauth.handle(new Request(issuer + "/oauth/token", { method: "POST", body: new URLSearchParams({
      grant_type: "authorization_code", client_id: client.id, redirect_uri: client.redirect, resource: target.resource,
      code: callback.searchParams.get("code"), code_verifier: verifier,
    }) }), env);
    assert.equal(exchange.status, 200);
    const token = await exchange.json();
    assert.equal(token.scope, scopes.join(" "));
    return async () => {
      const req = new Request(target.resource, { headers: { authorization: "Bearer " + token.access_token } });
      const resolved = await resolveBearer(req, env, { projectId, resource: client.resource, scope: "mcp:read" });
      if (!resolved.ok || resolved.principal.kind !== "app") return null;
      const { kind, userId, clientId, grantId, role, scopes } = resolved.principal;
      return { ...target, kind, userId, clientId, grantId, role, scopes };
    };
  }
  const compare = await buildComparison();
  const comparison = [];
  const operations = Array.from({ length: 194 }, (_, i) => ({ kind: "set-fields", modelId: "faq", recordId: "faq-" + i,
    generation: 1, values: { question: i === 0 ? "Long title " + "x".repeat(180) : "Question " + i } }));
  for (const locale of locales) {
    const db = await runtime.getD1Database("LEDGER_" + locale);
    await db.prepare(AUTHORING_LEDGER_SCHEMA).run();
    const ledger = createD1AuthoringLedger(db);
    const store = createD1HostedAuthoringStore(await runtime.getD1Database("WORKSPACE_" + locale), { domains: ["content"] });
    const provider = createHostedContentConformanceSeed().baselineProviders[0];
    for (let i = 0; i < 194; i++) provider.entries.push({ ...provider.entries[1], id: "faq-" + i, lifecycle: "draft" });
    await store.initialize(async () => ({ content: await contentRecordsFromHostedProvider(provider) }));
    const cms = await runtime.getD1Database("CMS_" + locale);
    await initializeD1Database(cms, createHostedContentConformanceSeed());
    const storage = createD1HostedStorage(cms);
    const initial = await storage.readHead();
    let interruptedDigest;
    const audits = new Set();
    const options = { target, ledger, reviewOrigin: issuer, reviewerAllowed: async id => id === owner.user, workspace: existingAuthoringWorkspace(store, "editor"),
      policy: async () => ({ revision: "v1", scopes: adminScopes, model: () => true, entry: () => true, field: () => true, path: () => true }),
      async published() {
        const { version, baselineProviders: [baseline] } = await storage.readHead();
        const { models, entries } = JSON.parse(JSON.stringify(baseline, (key, value) =>
          key === "providerId" && value === baseline.providerId ? WORKSPACE_CONTENT_PROVIDER_ID : value));
        return { release: version, models, entries, active: true, integration: "cms-only" };
      },
      usage: async () => ({ complete: true, paths: [] }),
      publish: { destination: "cms", providerId: provider.providerId, storage, digest: recordDigest, createId: randomUUID, now: () => new Date().toISOString(),
        source: async read => ({ origin: { id: "editor", kind: "workspace", captureDigest: "fixture" }, gitSha: "1".repeat(40),
          definition: initial.state.definition, basedOn: initial.state.baseline,
          providers: [await hostedProviderFromContentRecords(await read("content"), provider.providerId)] }),
        async record({ actorId, digest }) {
          assert.equal(actorId, owner.user);
          if (!interruptedDigest) { interruptedDigest = digest; throw new Error("Interrupted after disposable CMS commit"); }
          audits.add(digest);
        },
      } };
    const consoleApp = createTeamsConsole({ locale, stylesheet, bootstrapProject });
    const oauth = createOAuthServer({ ...consoleApp.oauthPages, resources: [{ path: client.resource, projectId, authoringEnvironment: "Staging", scopes: client.scopes }] });
    const editor = await connect(oauth, member, ["mcp:read", "mcp:edit", "mcp:bulk"]);
    const admin = await connect(oauth, owner, ["mcp:read", "mcp:publish"]);
    const mcp = createHostedAuthoringMcpSession({ ...options, authorize: editor });
    const source = (await mcp.call("composer_guide", {})).data.source;
    const { data: plan } = await mcp.call("composer_content_plan", { source, selection: { kind: "operations", operations } });
    let path = "/projects/sample/mcp/reviews/" + plan.operationId;
    const review = createHostedAuthoringReviewHandler({ ...options, console: consoleApp,
      current: plan => plan.kind === "publish" ? admin() : editor(), permits: async actor => actor.userId === owner.user });
    const page = await browser.newPage({ locale });
    await page.clock.setFixedTime(screenTime);
    let identity = owner;
    let sample;
    const serve = async route => {
      const r = route.request(), u = new URL(r.url());
      if (u.origin !== issuer) return route.abort();
      const request = new Request(u, { method: r.method(), headers: { ...r.headers(), ...identity.headers }, body: r.postData() });
      let response = sample && u.pathname === path ? await consoleApp.reviewPage(request, env, sample)
        : await oauth.handle(request, env) ?? await review(request, env) ?? await consoleApp.fetch(request, env);
      // Playwright routes only the first request of a redirect chain. Keep the
      // POST and its same-origin 303 follow-up inside the synthetic host.
      if (r.method() === "POST") {
        assert.equal(u.pathname, path);
        assert.equal(response.status, 303, "review decision");
        assert.equal(response.headers.get("location"), path);
        response = await review(new Request(issuer + path, { headers: identity.headers }), env);
        assert.equal(response?.status, 200, "review after decision");
      }
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    };
    await page.route("**/*", serve);
    async function inspect(name, url, status = 200) {
      assert.equal((await page.goto(issuer + url)).status(), status);
      for (const theme of ["light", "dark"]) for (const width of widths) {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        const tag = [locale, name, theme, width].join("-");
        if (name === "sample-unknown" || name === "reconciliation-needed") {
          const unknown = name === "sample-unknown";
          const status = page.locator(".zc-teams-review").getByRole("status");
          assert.ok(await status.isVisible(), tag);
          assert.equal(await status.innerText(), locale === "ja"
            ? (unknown ? "結果が不明です。再試行する前に処理の受領記録を確認してください。" : "CMSにはすでに反映されています。ワークスペースと監査の受領記録を確認してください。")
            : (unknown ? "Outcome unknown. Check the receipt before retrying." : "CMS updated. Check the workspace and audit receipt."), tag);
        }
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
        const measures = await page.evaluate(() => {
          const el = document.querySelector(".zc-teams-review .zc-button") ?? document.querySelector(".zc-button") ?? document.body;
          const css = window.getComputedStyle(el);
          return { width: document.documentElement.scrollWidth, client: window.innerWidth, box: el === document.body ? null : el.getBoundingClientRect().height,
            small: el.classList.contains("zc-button--small"), coarse: window.matchMedia("(pointer: coarse)").matches,
            font: css.fontFamily, size: css.fontSize, color: css.color, bg: css.getPropertyValue("--color-bg"), gutter: css.getPropertyValue("--zc-gutter"),
            control: css.getPropertyValue("--control-h"), checked: document.querySelectorAll("input:checked").length, focus: document.activeElement.tagName,
            clipped: [...document.querySelectorAll("button,pre,article,label")].some(node => node.scrollWidth > node.clientWidth + 1) };
        });
        const expected = name === "read-only" ? ["mcp:read"] : name === "member" ? memberScopes : name === "admin" ? adminScopes : [];
        const visibleScopes = await page.locator('input[name="scope"]:visible:enabled').evaluateAll(inputs =>
          inputs.filter(input => input.labels?.[0]?.innerText.trim()).map(input => input.value));
        assert.deepEqual(visibleScopes, expected, tag);
        metrics.push({ tag, ...measures, visibleScopes, screenTime });
        assert.equal(measures.width, measures.client, tag);
        assert.equal(measures.checked, 0, tag);
        if (measures.box !== null) assert.ok(measures.box >= (measures.coarse ? 44 : measures.small ? 32 : 36), tag);
        assert.ok(measures.gutter && measures.control && measures.bg && measures.font.includes("system-ui") && !measures.clipped, tag);
        await page.screenshot({ path: join(dir, tag + ".png"), fullPage: expected.length > 0 });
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
    assert.equal(await page.locator("table tbody tr").filter({ hasText: client.id }).count(), 1);
    await inspect("review", path);
    const touch = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
    await touch.route("**/*", serve);
    try {
      assert.equal((await touch.goto(issuer + path)).status(), 200);
      assert.ok(await touch.evaluate(() => window.matchMedia("(pointer: coarse)").matches));
      const controls = await touch.locator(".zc-teams-review .zc-button").evaluateAll(buttons => buttons.map(button => ({
        action: button.getAttribute("value") ?? "page", minimum: window.getComputedStyle(button).minHeight,
        height: button.getBoundingClientRect().height, clipped: button.scrollWidth > button.clientWidth + 1,
      })));
      assert.deepEqual(controls.map(button => button.action), ["page", "approve", "reject"]);
      assert.ok(controls.every(button => parseFloat(button.minimum) >= 44 && button.height >= 44 && !button.clipped));
      metrics.push({ tag: locale + "-review-touch-390", controls });
      await touch.screenshot({ path: join(dir, locale + "-review-touch-390.png"), fullPage: true });
    } finally { await touch.close(); }
    await page.locator('a[href*="offset=25"]').click();
    await page.waitForSelector("h1:focus");
    assert.ok((await page.locator("body").innerText()).includes("26–50 / 194"));
    await page.locator('button[value="reject"]').focus();
    await page.screenshot({ path: join(dir, locale + "-review-page-2.png"), fullPage: true });
    await Promise.all([
      page.waitForResponse(r => r.request().method() === "POST" && r.url() === issuer + path),
      page.keyboard.press("Enter"),
    ]);
    await page.waitForSelector("h1:focus");
    assert.ok((await page.locator("body").innerText()).includes(locale === "ja" ? "拒否済み" : "rejected"));
    await inspect("rejected", path);
    identity = member;
    await inspect("denied", path, 403);
    assert.ok(!(await page.locator("body").innerText()).includes(plan.digest));
    assert.equal(await page.locator('[name="decision"]').count(), 0);
    identity = owner;
    // The renderer can also be exercised without changing the review ledger or waiting for a real expiry.
    for (const state of ["expired", "stale", "applying", "succeeded", "unknown", "empty"]) {
      sample = { projectId, href: path, kind: "publish", state, digest: plan.digest, client: client.id, environment: target.environment,
        destination: "cms", counts: state === "empty" ? { changed: 0 } : plan.counts, offset: 0, total: state === "empty" ? 0 : 194,
        rows: state === "empty" ? [] : plan.diff.items, csrf: null };
      await inspect("sample-" + state, path);
      assert.equal(await page.locator('[name="decision"]').count(), 0);
    }
    sample = undefined;
    const { data: approved } = await mcp.call("composer_content_plan", { source, selection: { kind: "operations", operations } });
    path = "/projects/sample/mcp/reviews/" + approved.operationId;
    await page.goto(issuer + path);
    await page.locator('button[value="approve"]').click();
    await page.getByText(locale === "ja" ? "承認済み" : "Approved for one application", { exact: true }).waitFor();
    const args = { operationId: approved.operationId, digest: approved.digest, idempotencyKey: "fixture-194" };
    const result = await mcp.call("composer_content_apply", args);
    assert.equal(result.data?.outcome, "saved", JSON.stringify(result.error));
    assert.deepEqual(await mcp.call("composer_content_apply", args), result);
    assert.equal((await store.head("content")).generation, 1);
    // Reopen by GET so the intercepted decision POST is never submitted twice.
    await page.goto(issuer + path);
    await page.getByText(locale === "ja" ? "完了" : "Saved as drafts", { exact: true }).waitFor();

    // Separate admin grant and approval. Interrupt only after the disposable D1 publisher has committed.
    assert.deepEqual(await storage.readHead(), initial);
    const publisher = createHostedAuthoringMcpSession({ ...options, authorize: admin });
    const guide = await publisher.call("composer_guide", {});
    const { data: publication } = await publisher.call("composer_publish_plan", { source: guide.data.source });
    assert.equal(publication.counts.added, 194);
    path = "/projects/sample/mcp/reviews/" + publication.operationId;
    const publishArgs = { operationId: publication.operationId, digest: publication.digest, idempotencyKey: "fixture-publish" };
    const apply = () => publisher.call("composer_publish_apply", publishArgs);
    assert.equal((await apply()).ok, false);
    await inspect("publish-review", path);
    await page.locator('button[value="approve"]').click();
    await page.getByText(locale === "ja" ? "承認済み" : "Approved for one application", { exact: true }).waitFor();
    const interrupted = await apply();
    assert.equal(interrupted.data?.state, "reconciliation-needed");
    assert.equal(interrupted.data.outcome, "applied-to-CMS");
    const once = await storage.readHead();
    assert.equal(once.state.integrationFence, initial.state.integrationFence + 1);
    const receipt = await storage.readReceipt(COMPOSER_PUBLISH_ACTOR, interruptedDigest);
    assert.equal(receipt.result.publishedBy, owner.user);
    assert.equal(receipt.fingerprint, interruptedDigest);
    assert.equal((await store.head("content")).generation, 1);
    await inspect("reconciliation-needed", path);
    assert.equal(await page.locator('[name="decision"]').count(), 0);
    const recovered = await apply();
    assert.equal(recovered.data?.state, "succeeded");
    assert.deepEqual(await apply(), recovered);
    assert.deepEqual(await storage.readHead(), once);
    assert.deepEqual([...audits], [interruptedDigest]);
    assert.equal((await store.head("content")).generation, 2);
    const after = await hostedProviderFromContentRecords((await store.snapshot("content")).records, provider.providerId);
    assert.equal(after.entries.filter(row => /^faq-\d+$/.test(row.id) && row.lifecycle === "published").length, 194);
    comparison.push(...await compare(browser, dir, locale, after));
    await inspect("published", path);
    assert.equal(await page.locator('[name="decision"]').count(), 0);
    await page.close();
  }
  await writeFile(join(dir, "editor-comparison.json"), JSON.stringify(comparison, null, 2));
  console.log(comparison.length, "synthetic editor publish comparisons passed");
  await writeFile(join(dir, "metrics.json"), JSON.stringify(metrics, null, 2));
  console.log(metrics.length, "synthetic console renders passed");
} finally {
  await browser.close();
  await runtime.dispose();
  await rm(resourcePersistencePath, { recursive: true });
}
