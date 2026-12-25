// Brings the site's code-defined Content structure into an existing workspace. The workspace is seeded once, so models,
// fields and the Entries the project names that the code adds later would never arrive. Applying keeps every value and
// draft: changed models are rewritten (keeping their creation time), fields the code dropped are removed, and named
// Entries the workspace lacks are added. Models and Entries the code no longer names are left alone.
import { TransactionalContentStore } from "../content/storage/filesystem/transactional-store";
import type { ContentMutationOperation } from "../content/library/types";
import { contentEntryDigest } from "../content/library/publication";
import type { ContentEntryRecord, ContentModelRecord } from "../content/model";
import { sameValue } from "../hosted-content/validation";
import { WORKSPACE_CONTENT_PROVIDER_ID } from "./content-records";
import { HostedAuthoringError } from "./store";

/** What the code defines, in the workspace's own naming (`WORKSPACE_CONTENT_PROVIDER_ID` in references). */
export interface HostedWorkspaceStructure {
  models: readonly ContentModelRecord[];
  /** Entries the project names (a single page's copy, an Entry a rule points at), with their starting values. */
  entries: readonly ContentEntryRecord[];
}
export interface StructureOutcome { models: string[]; removedFields: string[]; entries: string[] }

function plan(current: { models: readonly ContentModelRecord[]; entries: readonly ContentEntryRecord[] }, structure: HostedWorkspaceStructure) {
  const operations: ContentMutationOperation[] = [];
  const outcome: StructureOutcome = { models: [], removedFields: [], entries: [] };
  for (const model of structure.models) {
    const existing = current.models.find(item => item.id === model.id);
    if (existing && sameValue(existing.document, model.document)) continue;
    if (existing) {
      if (existing.document.kind !== model.document.kind) {
        throw new HostedAuthoringError("incompatible", `The code changed content type "${model.id}" from ${existing.document.kind} to ${model.document.kind}; the workspace cannot follow that change.`);
      }
      const stored = current.entries.filter(entry => entry.modelId === model.id);
      for (const field of existing.document.fields) {
        const next = model.document.fields.find(item => item.id === field.id);
        if (!next) {
          operations.push({ kind: "remove-field", modelId: model.id, fieldId: field.id });
          outcome.removedFields.push(`${model.id}.${field.key}`);
        } else if (next.kind !== field.kind && stored.some(entry => Object.hasOwn(entry.values, field.id))) {
          throw new HostedAuthoringError("incompatible", `The code changed field "${model.id}.${field.key}" from ${field.kind} to ${next.kind} while Entries hold values for it; the workspace cannot follow that change.`);
        }
      }
    }
    operations.push({ kind: "put-model", record: { ...structuredClone(model), createdAt: existing?.createdAt ?? model.createdAt } });
    outcome.models.push(model.id);
  }
  const known = new Set(current.entries.map(entry => entry.id));
  for (const entry of structure.entries) {
    if (known.has(entry.id)) continue;
    // Saving cannot publish: a named Entry arrives as a draft and is marked published afterwards when it is published.
    operations.push({ kind: "put-entry", record: { ...structuredClone(entry), lifecycle: "draft" } });
    outcome.entries.push(entry.id);
  }
  return { operations, outcome };
}

/** Applies `structure` to the workspace's Content, or does nothing when it already matches. One retry on a conflict. */
export async function applyWorkspaceStructure(content: TransactionalContentStore, structure: HostedWorkspaceStructure): Promise<StructureOutcome> {
  for (let attempt = 0; ; attempt++) {
    const current = await content.readAll();
    const { operations, outcome } = plan(current, structure);
    if (!operations.length) return outcome;
    try {
      await content.transact({ expectedMutationToken: current.mutationToken, operations });
    } catch (error) {
      if (attempt === 0 && (error as { code?: string }).code === "conflict") continue;
      throw error;
    }
    const published = new Set(structure.entries.filter(entry => entry.lifecycle === "published").map(entry => entry.id));
    const added = (await content.readAll()).entries.filter(entry => outcome.entries.includes(entry.id) && published.has(entry.id) && entry.lifecycle === "draft");
    if (added.length) {
      await content.reconcilePublication(added.map(entry => ({
        ref: { providerId: WORKSPACE_CONTENT_PROVIDER_ID, modelId: entry.modelId, recordId: entry.id },
        expectedGeneration: entry.generation, expectedDigest: contentEntryDigest(entry), lifecycle: "published",
      })), await content.activationFence() + 1);
    }
    return outcome;
  }
}
