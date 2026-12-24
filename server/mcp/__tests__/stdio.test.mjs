import { createHash } from "node:crypto";
import sharp from "sharp";
import { spawn } from "node:child_process";
import { mkdtemp, realpath, symlink, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { expect, it } from "vitest";
import { readSession } from "../read.mjs";

const grant = { workspaceId: "studio", principal: "editor", grantId: "read1", profile: "read", active: true, permissionRevision: "policy1", expiresAt: null, previewOrigin: "http://127.0.0.1:4141" };
const source = { revision: "r1" };
const model = { providerId: "copy", modelId: "notes" };
const entry = { ...model, recordId: "orchard" };
const asset = { providerId: "media", assetId: "sky", versionId: "v1" };
const fields = [{ fieldId: "title", label: "Title", kind: "text", editable: false, required: true, schema: { type: "string" } }];
const locations = [{ path: "/", locationId: "heading", label: "Header", entry, fieldIds: ["title"], kind: "body" }];
const impact = { coverage: "partial", locations, issues: [] };
const projection = {
  workspaceId: "studio", principal: "editor", grantId: "read1", permissionRevision: "policy1", site: "Field Notes", ...source,
  pages: ["/", "/garden"].map(path => ({ page: { path, label: "Notes", parent: null, hasMetadata: false },
    composition: [], groups: [], locations: path === "/" ? locations : [], metadata: null, coverage: "partial" })),
  models: [{ model, label: "Notes", cardinality: "list", count: 1, canCreate: false, fields }],
  entries: [{ record: { entry, label: "Orchard", generation: 4, lifecycle: "draft" }, fields,
    values: { title: "Orchard", secret: "hidden property" }, impact }],
  assets: [{ asset, fileName: "sky.png", mime: "image/png", byteLength: 100, kind: "managed", selectable: false, folderId: null, sha256: "a".repeat(64) }],
  assetUsage: [{ asset, impact }],
};

it.each([
  ["no module", async () => {}, cwd => `no composer.mcp.mjs in ${cwd}. Run this command in the host directory that has one.`],
  ["a linked module", async cwd => { await writeFile(join(cwd, "real.mjs"), ""); await symlink("real.mjs", join(cwd, "composer.mcp.mjs")); }, cwd => `${join(cwd, "composer.mcp.mjs")} must be a regular file, not a link.`],
  ["a module that throws", cwd => writeFile(join(cwd, "composer.mcp.mjs"), 'throw new Error("no saved workspace");'), () => "no saved workspace"],
  ["an inactive grant", cwd => writeFile(join(cwd, "composer.mcp.mjs"), `export const authorize = async () => (${JSON.stringify({ ...grant, active: false })});`),
    () => "composer.mcp.mjs opened no session (Unavailable). Its authorize() must return an active, unexpired grant."],
])("says why it cannot start with %s", async (_label, prepare, reason) => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "composer-stdio-")));
  try {
    await prepare(cwd);
    const child = spawn(process.execPath, [resolve("bin/zudo-composer.mjs"), "mcp"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const output = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"]) child[name].on("data", chunk => { output[name] += chunk; });
    const code = await new Promise(done => child.once("close", done));
    expect({ code, ...output }).toEqual({ code: 1, stdout: "", stderr: `[zudo-composer] mcp failed: ${reason(cwd)}\n` });
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

it("negotiates stdio through the public bin, applies read schemas and rechecks revocation", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "composer-stdio-"));
  const policy = join(cwd, "policy.json");
  await writeFile(policy, JSON.stringify(grant));
  await writeFile(join(cwd, "composer.mcp.mjs"), `
    import {readFile} from "node:fs/promises";
    export const authorize = async () => JSON.parse(await readFile("policy.json", "utf8"));
    export const read = async () => (${JSON.stringify(projection)});
    export const preview = async (_grant, input) => ({...input.source, path:input.path, renderId:"render1",
      previewUrl:"http://127.0.0.1:4141/private/view", expiresAt:new Date(Date.now()+60000).toISOString(),issues:[]});
  `);
  const child = spawn(process.execPath, [resolve("bin/zudo-composer.mjs"), "mcp"], { cwd, stdio: "pipe" });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const send = async (method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const line = await lines.next();
    if (line.done) throw new Error(String(child.stderr.read()).slice(0,300));
    const response = JSON.parse(line.value);
    expect(response.id).toBe(id);
    return response;
  };
  const call = async (name, args = {}) => (await send("tools/call", { name: "composer_" + name, arguments: args })).result.structuredContent;
  try {
    child.stdin.write("x".repeat(65537) + "\n");
    expect(JSON.parse((await lines.next()).value).error.code).toBe(-32600);
    expect((await send("tools/list")).error.code).toBe(-32600);
    expect((await send("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } })).result.capabilities.tools).toBeTruthy();
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const tools = (await send("tools/list")).result.tools;
    expect(tools).toHaveLength(9);
    expect(tools.every(tool => tool.annotations.readOnlyHint)).toBe(true);
    expect((await call("guide")).data.revision).toBe("r1");
    const first = (await call("pages_list", { source, limit: 1 })).data;
    expect(first.items[0].path).toBe("/");
    const cursor = first.nextCursor;
    expect((await call("pages_list", { source, cursor, limit: 1 })).data.items[0].path).toBe("/garden");
    expect((await call("pages_list", { source, cursor, limit: 2 })).error.code).toBe("stale_source");
    expect((await call("page_get", { source, path: "/" })).data.locations).toEqual(locations);
    expect((await call("models_list", { source })).data.items[0].count).toBe(1);
    expect((await call("entries_list", { source, model, path: "/" })).data.items).toHaveLength(1);
    expect((await call("entry_get", { source, entry })).data.values).toEqual({ title: "Orchard" });
    expect((await call("entry_get", { source, entry: { ...entry, providerId: "outside" } })).error.code).toBe("not_found");
    expect((await call("assets_list", { source, asset })).data.items).toHaveLength(1);
    expect((await call("usage_get", { source, target: { entry, fieldId: "title" } })).data.coverage).toBe("partial");
    expect((await call("preview", { source, path: "/", locationId: "heading" })).data.renderId).toBe("render1");
    expect((await call("preview", { source, path: "/", includeImage: true })).error.code).toBe("unsupported");
    expect((await call("pages_list", { source: { revision: "r2" } })).error.code).toBe("stale_source");
    expect((await call("pages_list", { source: { draftId: "d1", generation: 0 } })).error.code).toBe("validation");
    expect((await call("guide", { root: "/tmp" })).error.code).toBe("validation");
    for (const name of ["draft_open", "draft_patch", "draft_get", "draft_asset_upload", "receipt_get", "publish", "delete"])
      expect((await call(name)).error.code).toBe("access_denied");
    await writeFile(policy, JSON.stringify({ ...grant, active: false }));
    expect((await call("guide")).error.code).toBe("access_denied");
    expect((await send("tools/list")).error).toBeDefined();
  } finally {
    child.stdin.end();
    child.kill();
    await rm(cwd, { recursive: true, force: true });
  }
});

it("withholds a result on permission changes, cross-workspace snapshots and missing renderers", async () => {
  let current = grant;
  const session = await readSession({ authorize: () => current, read: () => {
    current = { ...grant, permissionRevision: "changed" };
    return projection;
  } });
  expect((await session.call("composer_guide", {})).error.code).toBe("access_denied");
  const other = await readSession({ authorize: () => grant, read: () => ({ ...projection, workspaceId: "other" }) });
  expect((await other.call("composer_guide", {})).error.code).toBe("access_denied");
  const saved = await readSession({ authorize: () => grant, read: () => projection });
  expect((await saved.call("composer_preview", { source, path: "/" })).error.code).toBe("renderer_unavailable");
});

it("prepares isolated changes through the draft bin and recovers a receipt", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "composer-proposals-"));
  const data = globalThis.structuredClone(projection);
  data.entries[0].fields[0].editable = true;
  data.models[0].canCreate = true;
  data.pages[0].metadata = { owner: entry, templateId: "standard", titleSuffix: " | Studio", editable: ["title"] };
  await writeFile(join(cwd, "composer.mcp.mjs"), `
    export const authorize = () => (${JSON.stringify({ ...grant, profile: "draft" })});
    export const read = () => (${JSON.stringify(data)});
    export const drafts = { directory: process.cwd(), current: authorize,
      proposeId: (change, revision, pending) => !pending.length && !change.collectionId && revision === "r1" ? "new-note" : null,
      metadata: () => ({ templateId: "standard", owner: ${JSON.stringify(entry)},
        policy: { title: { fieldId: "title", suffix: " | Studio" } }, assets: { origin: "https://example.org", images: [] } }),
      decode: async (bytes, options) => {
      const { default: sharp } = await import(${JSON.stringify(import.meta.resolve("sharp"))});
      const image = sharp(bytes, options);
      const { format, width, height } = await image.metadata();
      await image.raw().toBuffer();
      return { format, width, height, pages: 1 };
    } };
  `);
  const child = spawn(process.execPath, [resolve("bin/zudo-composer.mjs"), "mcp"], { cwd, stdio: "pipe" });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const send = async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const line = await lines.next();
    if (line.done) throw new Error(String(child.stderr.read()).slice(0,300));
    return JSON.parse(line.value).result;
  };
  const call = async (name, args = {}) => (await send("tools/call", { name: "composer_" + name, arguments: args })).structuredContent;
  try {
    await send("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test" } });
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    expect((await send("tools/list")).tools).toHaveLength(14);
    expect(await call("guide")).toMatchObject({ ok: true, data: { access: "draft" } });
    const open = await call("draft_open", { baseRevision: "r1", operationKey: "open-operation", title: "Notes" });
    expect(open).toMatchObject({ ok: true, data: { generation: 0 } });
    const draftId = open.data.draftId;
    const operationKey = "patch-operation";
    const update = { kind: "entry.update", entry, expectedEntryGeneration: 4, fields: [{ op: "set", fieldId: "title", value: "Garden" }] };
    const input = { draftId, operationKey, expectedGeneration: 0, changes: [update] };
    expect((await call("draft_patch", { ...input, changes: [{ ...update, expectedEntryGeneration: 3 }] })).error.code).toBe("conflict");
    expect((await call("draft_patch", { ...input, changes: [update, update] })).error.code).toBe("validation");
    const result = await call("draft_patch", input);
    expect(result).toMatchObject({ ok: true, data: { draft: { generation: 1 } } });
    expect(await call("draft_patch", input)).toEqual(result);
    expect(await call("draft_get", { draftId })).toMatchObject({ ok: true, data: { changes: [{ before: "Orchard", after: "Garden" }] } });
    expect(await call("receipt_get", { operationKey })).toMatchObject({ ok: true, data: { status: "applied" } });
    expect((await call("entry_get", { source, entry })).data.values.title).toBe("Orchard");
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).png().toBuffer();
    const bytes = Buffer.concat([png], 1048576);
    const upload = { draftId, operationKey: "upload-operation", expectedGeneration: 1, fileName: "garden.png", mime: "image/png",
      sha256: createHash("sha256").update(bytes).digest("hex"), dataBase64: bytes.toString("base64") };
    const staged = await call("draft_asset_upload", upload);
    expect(staged).toMatchObject({ ok: true, data: { draft: { generation: 2 }, staged: { byteLength: 1048576 } } });
    expect(await call("draft_asset_upload", upload)).toEqual(staged);
    expect((await call("receipt_get", { operationKey: upload.operationKey })).data.staged).toEqual(staged.data.staged);
    const meta = { kind: "metadata.update", path: "/", templateId: "standard", values: { title: "Spring | Studio" } };
    const create = { kind: "entry.create", model, values: { title: "Autumn" } };
    const mixed = { draftId, operationKey: "mixed-operation", expectedGeneration: 2, changes: [create, meta] };
    expect((await call("draft_patch", { ...mixed, changes: [meta, update] })).error.code).toBe("validation");
    expect((await call("draft_patch", { ...mixed, changes: [create, create] })).error.code).toBe("access_denied");
    const saved = await call("draft_patch", mixed);
    expect(saved).toMatchObject({ ok: true, data: { created: [{ ...model, recordId: "new-note" }], draft: { generation: 3 } } });
    expect(await call("draft_patch", mixed)).toEqual(saved);
    expect((await call("draft_get", { draftId })).data.changes).toMatchObject([
      { kind: "set", before: "Orchard", after: "Spring" }, { kind: "create", before: null, after: "Autumn" },
    ]);
    expect((await call("publish", {})).error.code).toBe("access_denied");
  } finally {
    child.stdin.end();
    if (child.exitCode === null) await new Promise(resolve => child.once("exit", resolve));
    await rm(cwd, { recursive: true });
  }
});

it("pins the project preset and draft preview to current scope, generation and version", async () => {
  const { draftSession } = await import("../draft.mjs");
  const { imageSchema } = await import("../image-policy");
  const directory = await mkdtemp(join(tmpdir(), "image-proposal-"));
  const auth = { ...grant, profile: "draft", preset: "project-authoring" };
  const data = globalThis.structuredClone({ ...projection, preset: auth.preset });
  const ref = { ...asset, versionId: "a".repeat(64) };
  const next = { ...asset, versionId: "b".repeat(64) };
  data.assets = [ref, next].map(item => ({ ...data.assets[0], asset: item, selectable: true }));
  const row = data.entries[0];
  row.fields = [{ fieldId: "cover", label: "Cover", required: false, editable: true, kind: "asset-use", schema: imageSchema }];
  row.values = { cover: { asset: ref, alt: "Retain" } };
  const current = () => auth;
  let renders = 0;
  const session = await draftSession({ authorize: current, read: () => data, drafts: { directory, current },
    preview: async (_, input, changes) => {
      renders++;
      expect(changes[0].after).toEqual({ asset: next, alt: "Retain" });
      return { ...input.source, revision: "r1", path: "/", renderId: "r2", issues: [],
        previewUrl: grant.previewOrigin + "/private/review", expiresAt: new Date(Date.now() + 30000).toISOString() };
    } });
  try {
    const call = (name, args) => session.call("composer_" + name, args);
    const { draftId } = (await call("draft_open", { operationKey: "original-open", title: "Image", baseRevision: "r1" })).data;
    const patch = value => call("draft_patch", { draftId, operationKey: "replace-image", expectedGeneration: 0,
      changes: [{ kind: "entry.update", entry, expectedEntryGeneration: 4, fields: [{ op: "set", fieldId: "cover", value }] }] });
    expect((await patch({ asset: next, url: "/private" })).error.code).toBe("validation");
    expect((await patch({ asset: next })).ok).toBe(true);
    const preview = generation => call("preview", { source: { draftId, generation }, path: "/" });
    expect((await preview(0)).error.code).toBe("stale_source");
    expect((await preview(1)).ok).toBe(true);
    expect(row.values.cover.asset).toEqual(ref);
    for (const withheld of [ref, next]) {
      const saved = data.assets;
      data.assets = saved.filter(item => item.asset !== withheld);
      expect((await call("draft_get", { draftId })).error.code).toBe("access_denied");
      expect((await preview(1)).error.code).toBe("access_denied");
      data.assets = saved;
    }
    expect(renders).toBe(1);
    row.record.generation++;
    expect((await call("draft_get", { draftId })).error.code).toBe("stale_source");
    auth.preset = undefined;
    expect(await session.list()).toBeNull();
  } finally {
    session.close();
    await rm(directory, { recursive: true });
  }
});

it("reports a host read failure before any write as a non-commit error with a stderr diagnostic", async () => {
  const { draftSession } = await import("../draft.mjs");
  const directory = await mkdtemp(join(tmpdir(), "draft-read-failure-"));
  const auth = { ...grant, profile: "draft" };
  let broken = false;
  const read = () => {
    if (broken) throw new TypeError("projection failed at /home/editor/site/content.json");
    return globalThis.structuredClone(projection);
  };
  const session = await draftSession({ authorize: () => auth, read, drafts: { directory, current: () => auth } });
  const lines = [];
  const original = console.error;
  console.error = (...args) => { lines.push(args.join(" ")); };
  try {
    broken = true;
    const guide = await session.call("composer_guide", {});
    const open = await session.call("composer_draft_open", { operationKey: "open-after-failure", title: "Notes", baseRevision: "r1" });
    for (const response of [guide, open]) {
      expect(response.ok).toBe(false);
      expect(response.error).toMatchObject({ code: "unsupported", recovery: "stop" });
    }
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/composer_guide failed before any write: TypeError: projection failed at <path>/);
    expect(lines[1]).toMatch(/composer_draft_open failed before any write/);
    expect(lines.join("\n")).not.toContain("/home/editor");
    broken = false;
    expect((await session.call("composer_receipt_get", { operationKey: "open-after-failure" })).data.status).toBe("unknown");
  } finally {
    console.error = original;
    session.close();
    await rm(directory, { recursive: true });
  }
});
