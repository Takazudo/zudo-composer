// Real-browser half of the headless journey: an MCP client connected through hosted-teams OAuth proposes over
// Streamable HTTP, and a person opens the
// review link in the authenticated editor, sees the candidate rendered by the site renderer, and applies it.
// Local Worker runtime and local D1 only; nothing is deployed.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { articleRef } from "../article-cms/article-data.mjs";
import { HEADLESS_CLIENTS, HEADLESS_FOUNDER, startHeadlessHost } from "./host.mjs";
import { connectApp, signIn, teamBrowser } from "./oauth-client.mjs";

const welcome = articleRef("welcome");

export async function runHeadlessBrowserProof({ directory, artifacts } = {}) {
  const root = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), "headless-browser-"));
  const shots = artifacts ? resolve(artifacts) : join(root, "artifacts");
  await mkdir(shots, { recursive: true });
  const evidence = { checks: [], screenshots: [] };
  const check = (name, condition) => { assert.ok(condition, name); evidence.checks.push(name); };
  const host = await startHeadlessHost({ directory: join(root, "data"), ai: "off", headless: {
    publicRead: true, members: { [HEADLESS_FOUNDER]: "article-editor" },
  } });
  let browser;
  try {
    // The founder connects the synthetic agent client with read and propose; proposals are reviewed as article-editor.
    const member = await signIn(teamBrowser(host.url), host.mail, HEADLESS_FOUNDER);
    const { access_token: token } = await connectApp(host.url, member, HEADLESS_CLIENTS.find(client => client.id === "proof-agent"), { scopes: ["read", "propose"] });
    let id = 0;
    const tool = async (name, args) => {
      const response = await fetch(`${host.url}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }) });
      return (await response.json()).result.structuredContent;
    };
    const current = await tool("composer_entry_get", { entry: welcome });
    const title = "Welcome to our journal";
    const created = await tool("composer_proposal_create", { entry: welcome, expected: current.data.expected, values: { title }, summary: "Warmer title" });
    check("the MCP client receives an open proposal with a review link", created.ok && created.data.state === "open");

    browser = await chromium.launch({ headless: true });
    for (const [colorScheme, width] of [["light", 1280], ["dark", 1280], ["light", 768], ["dark", 768]]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme });
      const page = await context.newPage();
      await page.goto(created.data.reviewUrl);
      const panel = page.locator(".article-ai");
      await panel.getByText("Ready for review — not applied.").waitFor({ timeout: 30_000 });
      const candidate = page.frameLocator('iframe[title="AI candidate preview"]');
      if (colorScheme === "light" && width === 1280) {
        check("the review link selects the Article and loads the MCP proposal", (await page.getByRole("textbox", { name: "Title" }).inputValue()) === current.data.values.title);
        check("the panel names the remote MCP agent as the proposer", (await panel.locator("[data-ai-provider]").textContent()) === "Proposed by Remote MCP (proof-agent).");
        check("the candidate is rendered by the site renderer", await candidate.locator('article[data-article="welcome"] h2').textContent() === title);
      }
      const file = join(shots, `headless-review-${colorScheme}-${width}.png`);
      await page.screenshot({ path: file, fullPage: true });
      evidence.screenshots.push(file);
      if (colorScheme === "dark" && width === 768) {
        await page.getByRole("button", { name: "Apply proposal" }).click();
        await panel.getByText("Applied as a new revision.").waitFor({ timeout: 30_000 });
        const applied = join(shots, "headless-applied-dark-768.png");
        await page.screenshot({ path: applied, fullPage: true });
        evidence.screenshots.push(applied);
      }
      await context.close();
    }
    check("the person applied it in the editor and MCP sees the result", (await tool("composer_proposal_get", { proposalId: created.data.proposal.id })).data.state === "applied" &&
      (await tool("composer_entry_get", { entry: welcome })).data.values.title === title);
  } finally {
    await browser?.close();
    await host.close();
  }
  await writeFile(join(root, "headless-browser-proof-report.json"), JSON.stringify(evidence, null, 2) + "\n");
  return evidence;
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const evidence = await runHeadlessBrowserProof({ directory: process.argv[2], artifacts: process.argv[3] });
  console.log(`headless browser proof: ${evidence.checks.length} checks passed`);
}
