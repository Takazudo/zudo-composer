import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { defineComponent, defineComponentPack } from "@zudo-composer/component-contract";
import { composer } from "../../config/config";
import { createFilesystemAssetStore, defineSite, node, initializeAuthoringWorkspace, captureAuthoringWorkspace, compareSourceStructure } from "../../authoring.mjs";
import { nativeReview } from "../review.mjs";
import { proposals } from "../proposals.mjs";

it("applies only the reviewed generation through the native history owner", async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "review-proof-"));
  const store = proposals(workspaceRoot, { workspaceId: "proof", principal: "user", grantId: "local", permissionRevision: "v1" }, () => true);
  try {
    const pack = defineComponentPack({ packId: "review-proof", packVersion: "1.0.0", components: [defineComponent()(props => props.text, {
      id: "paragraph", schemaVersion: 1, title: "Paragraph", description: "Proof", category: "Proof",
      source: { module: "review-proof/components", exportKind: "named", exportName: "Paragraph" },
      defaults: { text: "" }, fields: [{ kind: "text", prop: "text", label: "Text" }],
    })] });
    const composerConfig = composer({ workspaceRoot, pack: "review-proof/components",
      nativeEditing: { source: "workspace" } }, { env: {} });
    await createFilesystemAssetStore({ assetsStoreRoot: composerConfig.paths.assets });
    const site = defineSite({ id: "proof", name: "Proof", componentPack: pack });
    const page = site.page({ id: "home", name: "Home", root: [node("paragraph", { text: "Home" }, {}, "paragraph")] });
    const model = site.model({ id: "copy", name: "Copy", kind: "single", fields: [{ key: "title", kind: "text" }] });
    site.entry(model, { id: "intro", values: { title: "Original" } });
    site.sitemap({ id: "main", name: "Main", root: { id: "home", title: "Home", page } });
    await initializeAuthoringWorkspace({ composerConfig, pack, project: site.toSiteProject(), workspaceId: "proof" });
    const options = { composerConfig, pack, packIdentity: { specifier: "review-proof/components", source: "self", digest: "a".repeat(64),
      compiler: "compiler-proof", contractDigest: "c".repeat(64) }, renderer: { id: "review-renderer", version: "1", module: "review-proof/renderer", digest: "d".repeat(64) } };
    const snapshot = await captureAuthoringWorkspace(options);
    const policy = { version: 1, workspaceId: "proof", project: snapshot.project, templatePolicy: {} };
    const { fingerprint } = compareSourceStructure({ ...options, snapshot, policy, recovery: "clear" });
    const source = { ...options, policy, approvedFingerprint: fingerprint, recovery: async () => "clear", permits: actor => actor === "owner" };
    const review = await nativeReview(store, { source, editor: () => "owner" });
    const row = snapshot.project.providers.content[0].entries[0];
    const entry = { providerId: snapshot.project.providers.content[0].id, modelId: row.modelId, recordId: row.id };
    const fieldId = model.fieldId("title");
    const diff = { entry, fieldId, before: "Original", after: "Approved", kind: "set" };
    const { draftId } = store.stage("composer_draft_open", { operationKey: "open", baseRevision: snapshot.digest }, snapshot.digest,
      () => ({ overlay: { title: "Edit", changes: {} } }));
    store.stage("composer_draft_patch", { operationKey: "patch", draftId, expectedGeneration: 0 }, snapshot.digest,
      () => ({ overlay: { title: "Edit", changes: { title: { diff, expectedEntryGeneration: row.generation } } } }));
    expect(await review.inspect(draftId)).toMatchObject({ changes: [diff], context: {
      fields: [{ available: true, current: "Original", changed: false, usages: [] }], diagnostics: [],
    } });
    let checks = 0;
    const limited = await nativeReview(store, { source: { ...source, permits: () => checks === 1 },
      editor: () => { checks++; return "owner"; } });
    await expect(limited.inspect(draftId)).rejects.toThrow("access_denied");
    await expect(limited.decide(draftId, 1, "reject")).rejects.toThrow("access_denied");
    await expect(review.decide(draftId, 0, "accept")).rejects.toThrow("conflict");
    expect((await captureAuthoringWorkspace(options)).digest).toBe(snapshot.digest);
    expect(await review.decide(draftId, 1, "accept")).toMatchObject({ state: "accepted" });
    expect((await captureAuthoringWorkspace(options)).project.providers.content[0].entries[0].values[fieldId]).toBe("Approved");
    // Accept moved the revision and generation itself; the decided proposal reports no conflict.
    expect(await review.inspect(draftId)).toMatchObject({ state: "accepted", stale: false, context: { diagnostics: [] } });
  } finally {
    store.close();
    await rm(workspaceRoot, { recursive: true });
  }
});
