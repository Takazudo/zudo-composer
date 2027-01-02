import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { build, createServer } from "vite";
import { adminPagesPlugin } from "../../plugins/admin-pages.mjs";
import { FILE_PROVIDER_CAPABILITY_HEADER } from "../../plugins/file-provider-http.mjs";
import { createHostedAuthoringServer } from "../../src/hosted-authoring/server";
import type { AdminPageService } from "../../src/shared/admin-page-access";
import { parseAdminPages } from "../../src/shared/admin-pages";

const pages = parseAdminPages([{ id: "inventory", label: "Inventory", prefix: "/inventory", module: "example/inventory", icon: "layers", permissions: ["stock.read"] }]);
const identity = { actorId: "editor", projectId: "stationery", grants: ["stock.read"], locale: "en" };
const data = { pageId: "inventory", operation: "list", actorId: "editor", projectId: "stationery" };
const registry = resolve("src/app/admin-pages/installed.ts");
const hosts: string[] = [];
async function host() {
  const root = await mkdtemp(join(tmpdir(), "composer-admin-"));
  hosts.push(root);
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "example", type: "module", exports: { "./inventory": "./inventory.js" } }));
  await writeFile(join(root, "inventory.js"), 'export function mount(root) { root.textContent = "Stock levels"; }');
  return root;
}
afterEach(async () => { for (const root of hosts.splice(0)) await rm(root, { recursive: true, force: true }); });

describe("editor-only admin pages", () => {
  it("builds a separate hosted chunk with no development capability or host path", async () => {
    const root = await host();
    const result = await build({ configFile: false, root, logLevel: "silent",
      plugins: [adminPagesPlugin(root, pages, { authoringBase: "/authoring" })],
      build: { write: false, rollupOptions: { input: registry, preserveEntrySignatures: "strict" } },
    });
    if (!("output" in result)) throw new Error("Expected a single build.");
    const chunks = result.output.filter(file => file.type === "chunk");
    const entry = chunks.find(chunk => chunk.isEntry)!;
    expect(entry.code).toContain("/authoring/admin-pages");
    expect(entry.code).not.toContain(FILE_PROVIDER_CAPABILITY_HEADER);
    expect(entry.code).not.toContain(root);
    expect(entry.code).not.toContain("Stock levels");
    expect(chunks.find(chunk => chunk.isDynamicEntry)?.code).toContain("Stock levels");
  });

  it("requires the dev server capability, same origin and a fresh operation grant", async () => {
    const root = await host();
    const execute = vi.fn(async () => ["Pencils"]);
    const service: AdminPageService = { authorize: vi.fn(async () => ({ ...identity, execute })) };
    const plugin = adminPagesPlugin(root, pages, { service });
    const server = await createServer({ configFile: false, root, logLevel: "silent", server: { port: 0, host: "127.0.0.1" },
      optimizeDeps: { noDiscovery: true }, plugins: [plugin] });
    try {
      await server.listen();
      const url = server.resolvedUrls!.local[0]!;
      // Installed editor imports can carry Vite's dependency version.
      const load = plugin.load;
      if (typeof load !== "function") throw new Error("Missing registry loader");
      const source = (id: string) => Reflect.apply(load, null, [id]);
      const bare = source(registry);
      expect(typeof bare).toBe("string");
      expect(source(registry + "?v=dd407584") === bare).toBe(true);
      for (const suffix of [".other?v=dd407584", "?raw", "?v=dd407584&url"]) {
        expect(source(registry + suffix)).toBeUndefined();
      }
      const { installedAdminPages } = await server.ssrLoadModule(registry + "?v=dd407584");
      expect(installedAdminPages.pages[0].id).toBe("inventory");
      const sent = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response());
      await installedAdminPages.send(data, new AbortController().signal);
      const headers = sent.mock.calls[0]![1]!.headers as Record<string, string>;
      sent.mockRestore();
      const post = (extra: Record<string, string>) => fetch(new URL("/__zudo_composer_admin_pages", url), {
        method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: new URL(url).origin, ...extra },
        body: JSON.stringify(data),
      });
      expect((await post({})).status).toBe(401);
      expect((await post({ ...headers, origin: "https://other.test" })).status).toBe(403);
      expect(execute).not.toHaveBeenCalled();
      expect(await (await post(headers)).json()).toEqual({ value: ["Pencils"] });
      expect(execute).toHaveBeenCalledOnce();
    } finally { vi.restoreAllMocks(); await server.close(); }
  });

  it("refuses unregistered pages after membership without opening storage", async () => {
    const forbidden = () => { throw new Error("Unexpected storage"); };
    const server = createHostedAuthoringServer({
      db: { prepare: forbidden, batch: forbidden }, seed: forbidden, basePath: "/authoring",
      authorize: async request => request.headers.has("actor") ? identity : new Response(null, { status: 401 }),
    });
    const post = (headers: HeadersInit) => server.handle(new Request("https://example.test/authoring/admin-pages", {
      method: "POST", headers, body: JSON.stringify(data),
    }));
    expect((await post({}))?.status).toBe(401);
    expect((await post({ actor: "editor" }))?.status).toBe(404);
  });

  it("checks hosted membership and page grants again without initializing persistence", async () => {
    const seed = vi.fn(() => ({}));
    const execute = vi.fn(async () => ["Pencils"]);
    const authorize = vi.fn(async () => ({ ...identity, execute }));
    const server = createHostedAuthoringServer({
      db: { prepare: vi.fn(), batch: vi.fn() }, seed, basePath: "/authoring",
      authorize: async request => request.headers.has("actor") ? { actorId: request.headers.get("actor")! } : new Response(null, { status: 401 }),
      adminPages: { pages, service: { authorize } },
    });
    const post = async (actor?: string) => (await server.handle(new Request("https://example.test/authoring/admin-pages", {
      method: "POST", headers: { "content-type": "application/json", ...(actor ? { actor } : {}) }, body: JSON.stringify(data),
    })))!;
    expect((await post()).status).toBe(401);
    expect(authorize).not.toHaveBeenCalled();
    expect((await post("other")).status).toBe(403);
    expect((await post("editor")).status).toBe(200);
    authorize.mockResolvedValueOnce({ ...identity, grants: [], execute });
    expect((await post("editor")).status).toBe(403);
    expect(execute).toHaveBeenCalledOnce();
    expect(seed).not.toHaveBeenCalled();
  });
});
