import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { ASSET_SCHEMA_VERSION, type AssetSnapshot } from "../../assets/model";
import { activeSiteProjectComponentManifest } from "../../app/site-project-manifest";
import { loadSampleSiteProject } from "../../test/site-project-fixture";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

const noFiles: AssetSnapshot = { schemaVersion: ASSET_SCHEMA_VERSION, mutationToken: "0".repeat(64), records: [], folders: [] };

describe("hosted demo", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "serviceWorker", { value: { controller: {}, addEventListener: vi.fn(), register: vi.fn(async () => ({})) }, configurable: true });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); });

  async function bundled() {
    const project = loadSampleSiteProject({ componentPack: activeSiteProjectComponentManifest });
    vi.resetModules();
    vi.doMock("virtual:demo-editor-project", () => ({ project }));
    vi.doMock("virtual:hosted-demo-seed", () => ({ assets: noFiles }));
    return { project, ...await import("../bootstrap") };
  }

  it("opens the bundled sample and knows it as what visitors see", async () => {
    const { project, bootstrapHostedDemo } = await bundled();
    const { integration } = await bootstrapHostedDemo();
    const capture = await integration.captureWorkspace();
    expect(capture.status === "ready" && capture.project.name).toBe(project.name);
    expect(await integration.readPublishedContent?.()).toEqual(project.providers.content);
  });

  it("opens in a browser that allows no service worker", async () => {
    Object.defineProperty(navigator, "serviceWorker", { value: undefined, configurable: true });
    const { bootstrapHostedDemo } = await bundled();
    const { integration } = await bootstrapHostedDemo();
    expect((await integration.getCurrentSiteProject()).status).toBe("ready");
  });

  it("opens when the browser refuses the worker", async () => {
    Object.defineProperty(navigator, "serviceWorker", { value: { controller: null, addEventListener: vi.fn(), register: async () => { throw new DOMException("The operation is insecure.", "SecurityError"); } }, configurable: true });
    const { bootstrapHostedDemo } = await bundled();
    await expect(bootstrapHostedDemo()).resolves.toBeDefined();
  });

  it("listens to nothing in a document that only shows the public site", async () => {
    const { createHostedDemoIntegration } = await bundled();
    const clicks = vi.spyOn(document, "addEventListener");
    const messages = vi.spyOn(window, "addEventListener");
    await createHostedDemoIntegration();
    expect(clicks).not.toHaveBeenCalled();
    expect(messages.mock.calls.filter(([type]) => type === "message")).toEqual([]);
  });
});
