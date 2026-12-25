import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import { composer } from "../../config/config";
import { createFilesystemAssetStore } from "../../../src/assets/storage/filesystem/store";
import { initializeAuthoringWorkspace } from "../../edit/initialize-workspace";
import { defineSite, node } from "../../../src/site-project/authoring";
import type { SiteProject } from "../../../src/site-project/model";
import { captureAuthoringWorkspace } from "../capture";
import { compareSourceStructure } from "../source-policy";
import { listSourceTrash, republishSourceEntry, restoreSourceEntry, trashSourceEntry, unpublishSourceEntry } from "../source-content";
import { sourceEntryUses } from "../../../src/site-project/source-entries";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function sourceHost() {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "source-unpublish-")); roots.push(workspaceRoot);
  const pack = defineComponentPack({ packId: "unpublish-proof", packVersion: "1.0.0", components: [defineComponent<{ text: string }>()((props: { text: string }) => props.text, {
    id: "paragraph", schemaVersion: 1, title: "Paragraph", description: "Proof", category: "Proof",
    source: { module: "unpublish-proof/components", exportKind: "named", exportName: "Paragraph" },
    defaults: { text: "" }, fields: [{ kind: "text", prop: "text", label: "Text" }],
  })] });
  const composerConfig = composer({ workspaceRoot, pack: "unpublish-proof/components", nativeEditing: { source: "workspace" } }, { env: {} });
  await createFilesystemAssetStore({ assetsStoreRoot: composerConfig.paths.assets });
  const site = defineSite({ id: "proof", name: "Proof", componentPack: pack });
  const page = site.page({ id: "home", name: "Home", root: [node("paragraph", { text: "Home" }, {}, "paragraph")] });
  const model = site.model({ id: "news", name: "News", kind: "collection", fields: [{ key: "title", kind: "text" }] });
  site.entry(model, { id: "first", values: { title: "First" } });
  site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page } });
  await initializeAuthoringWorkspace({ composerConfig, pack, project: site.toSiteProject(), workspaceId: "proof" });
  const options = { composerConfig, pack, packIdentity: { specifier: "unpublish-proof/components", source: "self", digest: "a".repeat(64), compiler: "compiler-proof", contractDigest: "c".repeat(64) }, renderer: { id: "unpublish-renderer", version: "1", module: "unpublish-proof/renderer", digest: "d".repeat(64) } };
  const snapshot = await captureAuthoringWorkspace(options);
  const policy = { version: 1, workspaceId: snapshot.workspaceId, project: structuredClone(snapshot.project), templatePolicy: {} } as const;
  const comparison = compareSourceStructure({ ...options, snapshot, policy, recovery: "clear" });
  if (comparison.status !== "equivalent") throw new Error("Expected an equivalent source projection.");
  return { ...options, policy, approvedFingerprint: comparison.fingerprint, recovery: async () => "clear" as const };
}

const entry = { providerId: "content-filesystem", modelId: "news", recordId: "first" };
const stored = async (host: Awaited<ReturnType<typeof sourceHost>>) => (await captureAuthoringWorkspace(host)).project.providers.content[0]!.entries.find(row => row.id === "first");

it("unpublishes an unused published Entry once, fenced by its generation", async () => {
  const host = await sourceHost();
  const before = (await stored(host))!;
  expect(before.lifecycle).toBe("published");
  await expect(unpublishSourceEntry(host, { entry, expectedGeneration: before.generation + 1 })).rejects.toMatchObject({ code: "revision-conflict" });
  await expect(unpublishSourceEntry({ ...host, recovery: async () => "pending" }, { entry, expectedGeneration: before.generation })).rejects.toThrow(/recovery/);
  expect(await unpublishSourceEntry(host, { entry, expectedGeneration: before.generation })).toEqual({ id: "first", lifecycle: "draft" });
  const after = (await stored(host))!;
  expect(after.lifecycle).toBe("draft");
  expect(after.values).toEqual(before.values);
  await expect(unpublishSourceEntry(host, { entry, expectedGeneration: after.generation })).rejects.toMatchObject({ code: "invalid-request" });
  await expect(unpublishSourceEntry(host, { entry: { ...entry, recordId: "missing" }, expectedGeneration: 0 })).rejects.toMatchObject({ code: "not-found" });
});

it("publishes an unpublished Entry again, fenced by its generation", async () => {
  const host = await sourceHost();
  const before = (await stored(host))!;
  await expect(republishSourceEntry(host, { entry, expectedGeneration: before.generation })).rejects.toMatchObject({ code: "invalid-request" });
  await unpublishSourceEntry(host, { entry, expectedGeneration: before.generation });
  const draft = (await stored(host))!;
  await expect(republishSourceEntry(host, { entry, expectedGeneration: before.generation })).rejects.toMatchObject({ code: "revision-conflict" });
  expect(await republishSourceEntry(host, { entry, expectedGeneration: draft.generation })).toEqual({ id: "first", lifecycle: "published" });
  expect(await stored(host)).toMatchObject({ lifecycle: "published", values: before.values });
});

it("trashes only an unpublished Entry and restores it as a draft with the values it was trashed with", async () => {
  const host = await sourceHost();
  const published = (await stored(host))!;
  await expect(trashSourceEntry(host, { entry, expectedGeneration: published.generation })).rejects.toThrow(/Unpublish the entry/);
  await unpublishSourceEntry(host, { entry, expectedGeneration: published.generation });
  const draft = (await stored(host))!;
  await expect(trashSourceEntry(host, { entry, expectedGeneration: draft.generation + 1 })).rejects.toMatchObject({ code: "revision-conflict" });
  expect(await listSourceTrash(host, { modelId: "news" })).toEqual([]);
  expect(await trashSourceEntry(host, { entry, expectedGeneration: draft.generation })).toEqual({ id: "first" });
  expect(await stored(host)).toBeUndefined();
  const trash = await listSourceTrash(host, { modelId: "news" });
  expect(trash).toMatchObject([{ recordId: "first", values: draft.values }]);
  await expect(restoreSourceEntry(host, { entry, revisionId: "stale" })).rejects.toMatchObject({ code: "revision-conflict" });
  expect(await restoreSourceEntry(host, { entry, revisionId: trash[0]!.revisionId })).toEqual({ id: "first", lifecycle: "draft" });
  const restored = (await stored(host))!;
  expect(restored).toMatchObject({ lifecycle: "draft", values: draft.values });
  expect(await listSourceTrash(host, { modelId: "news" })).toEqual([]);
  await expect(restoreSourceEntry(host, { entry, revisionId: trash[0]!.revisionId })).rejects.toMatchObject({ code: "invalid-request" });
});

it("names every saved record that still points at the Entry, and skips the Entry itself", () => {
  const ref = { providerId: "content", modelId: "products", recordId: "lamp" };
  const project = {
    providers: {
      compositions: [{ id: "compositions", records: [{ id: "landing", document: { name: "Landing", root: [{ props: { featured: ref } }] } }, { id: "about", document: { name: "About" } }] }],
      mappings: [{ id: "mappings", records: [
        { id: "spotlight", document: { name: "Spotlight", pins: [ref] } },
        { id: "product-page", document: { name: "Product page", mode: { kind: "single" }, contentModel: { providerId: "content", recordId: "products" } } },
        { id: "listing", document: { name: "Listing", mode: { kind: "collection" }, contentModel: { providerId: "content", recordId: "products" } } },
      ] }],
      sitemaps: [{ id: "sitemaps", records: [{ id: "main", document: { name: "Main", root: [{ entry: { ...ref } }] } }] }],
      content: [{ id: "content", models: [{ id: "products", document: { name: "Products" } }], entries: [
        { id: "lamp", modelId: "products", values: { self: ref } },
        { id: "desk", modelId: "products", values: { related: [ref] } },
        { id: "chair", modelId: "products", values: { related: [{ ...ref, recordId: "desk" }] } },
      ] }],
    },
    collectionAttachments: [{ entries: [ref] }],
  } as unknown as SiteProject;
  expect(sourceEntryUses(project, ref).map(use => use.label)).toEqual([
    'Page design "Landing"', 'Content rule "Spotlight"', 'Content rule "Product page"', 'Sitemap "Main"', 'Entry "desk" in Products', "Attached list 1",
  ]);
  expect(sourceEntryUses(project, { ...ref, providerId: "other" })).toEqual([]);
});
