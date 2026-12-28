import type { Stats } from "node:fs";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import {
  COMPOSITION_PROVIDERS,
  CompositionPersistenceError,
  compareCompositionSummariesNewestFirst,
  isSafeCompositionRecordId,
  loadCompositionRecord,
  summarizeComposition,
  validateCompositionRecord,
  type CompositionLoadOutcome,
  type CompositionLifecycleStore,
  type CompositionDerivedOutputOutcome,
  type CompositionDerivedOutputRecordOutcome,
  type CompositionDependent,
  type CompositionDeleteOutcome,
  type CompositionPersistenceOperation,
  type CompositionRecord,
  type CompositionSaveOutcome,
  type CompositionSummary,
  type CompositionUnpublishOutcome,
} from "../../library";
import { cloneJson } from "../../../shared/json";
import { SafeRootFilesystem, withMutationLock, type DurableExtraErrorCode } from "../../../shared/node-fs";
import { ReviewedEditJournal, type ReviewedCompositionEdit } from "./reviewed-edit";
import type {
  FilesystemCompositionStoreOptions,
  FilesystemDerivedOutputPlan,
  FilesystemDerivedOutputRequest,
} from "./types";

const JSON_SUFFIX = ".composition.json";
const JSX_SUFFIX = ".tsx";
const OWNED_JSON_PATTERN = /^composition-([a-z0-9](?:[a-z0-9_-]{0,126}[a-z0-9])?)\.composition\.json$/;
/** How many times a read re-reads its dependency closure before giving up. */
const STALE_PLAN_ATTEMPTS = 3;
function errorCode(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("code" in value)) return undefined;
  return typeof value.code === "string" ? value.code : undefined;
}

function sameFile(a: Stats, b: Stats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function compareNames(a: { name: string }, b: { name: string }): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function operationError(
  operation: CompositionPersistenceOperation,
  code: "blocked" | "validation" | "read-failed" | "write-failed" | "conflict" | "commit-uncertain",
  message: string,
  cause?: unknown,
): CompositionPersistenceError {
  return new CompositionPersistenceError(
    operation,
    code,
    message,
    code === "read-failed" || code === "write-failed" || code === "conflict",
    cause === undefined ? undefined : { cause },
  );
}

function rethrow(
  operation: CompositionPersistenceOperation,
  code: "read-failed" | "write-failed",
  message: string,
  cause: unknown,
): never {
  if (cause instanceof CompositionPersistenceError) throw cause;
  throw operationError(operation, code, message, cause);
}

interface CanonicalResult {
  outcome: CompositionLoadOutcome;
  stats: Stats;
}

/** One canonical file as it was read, before its record is decoded. */
interface CanonicalFile {
  id: string;
  text: string;
  stats: Stats;
}

function sameFiles(a: readonly CanonicalFile[], b: readonly CanonicalFile[]): boolean {
  return a.length === b.length && a.every((file, index) => file.id === b[index]!.id && file.text === b[index]!.text);
}

interface ClosureEntry {
  id: string;
  outcome: CompositionLoadOutcome;
  /** Undefined only for a new put record that is not on disk yet. */
  stats?: Stats;
}

/**
 * A same-provider snapshot captured under the root queue. The snapshot
 * is checked again under that queue after planning and before mutation, so a
 * browser planning round cannot write against a different canonical dependency.
 */
interface DependencyClosure {
  entries: readonly ClosureEntry[];
  byId: ReadonlyMap<string, ClosureEntry>;
  records: readonly CompositionRecord[];
}

export class FilesystemCompositionStore implements CompositionLifecycleStore {
  readonly provider = COMPOSITION_PROVIDERS.files;
  private lastSnapshot: { files: readonly CanonicalFile[]; mutationToken: string } | undefined;

  /** Internal read barrier for another domain's reviewed commit. The callback
   * must not reenter this Composition store or mutate its root. A foreign
   * uncertain commit must not strand our read-only writer lock. */
  async withSnapshotBarrier<T>(action: (snapshot: { mutationToken: string; records: readonly CompositionRecord[] }) => Promise<T>): Promise<T> {
    const outcome = await this.run("list", async () => {
      const snapshot = this.fingerprint("list", await this.readDependencyClosure("list"));
      try { return { ok: true as const, value: await action(snapshot) }; }
      catch (error) { return { ok: false as const, error }; }
    });
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }

  /** Content fingerprint, not a filesystem transaction or notification counter. */
  async snapshot(): Promise<{ mutationToken: string; records: readonly CompositionRecord[] }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await this.readFilesForRead("list");
      const after = await this.readFilesForRead("list");
      if (!sameFiles(before, after)) continue;
      const snapshot = this.fingerprint("list", this.closureOf(after));
      this.lastSnapshot = { files: after, mutationToken: snapshot.mutationToken };
      return snapshot;
    }
    throw operationError("list", "conflict", "Canonical Composition files changed during snapshot capture. Retry.");
  }

  private fingerprint(operation: CompositionPersistenceOperation, closure: DependencyClosure): { mutationToken: string; records: readonly CompositionRecord[] } {
    if (closure.entries.some(({ outcome }) => outcome.status !== "loaded")) throw operationError(operation, "validation", "Invalid canonical Composition prevents snapshot capture.");
    const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, canonical(child)])) : value;
    const records = [...closure.records].sort((a, b) => a.id.localeCompare(b.id));
    return { mutationToken: createHash("sha256").update(JSON.stringify(canonical(records))).digest("hex"), records };
  }

  /** The token stands for the files' content, so files that still read the same need no decoding. */
  async mutationToken(): Promise<string> {
    const known = this.lastSnapshot;
    if (known && sameFiles(known.files, await this.readFilesForRead("list"))) return known.mutationToken;
    return (await this.snapshot()).mutationToken;
  }

  private constructor(
    private readonly filesystem: SafeRootFilesystem<CompositionPersistenceOperation, DurableExtraErrorCode>,
    private readonly provideJsx: FilesystemCompositionStoreOptions["provideJsx"],
    private readonly now: () => string,
    private readonly readOnly: boolean,
  ) {}

  private get operations() {
    return this.filesystem.operations;
  }

  private get realRoot(): string {
    return this.filesystem.realRoot;
  }

  static async create(
    options: FilesystemCompositionStoreOptions,
  ): Promise<FilesystemCompositionStore> {
    const filesystem = await SafeRootFilesystem.create<CompositionPersistenceOperation, DurableExtraErrorCode>({
      root: options.compositionsRoot,
      existingOnly: options.readOnly === true,
      operations: options.operations,
      randomToken: options.randomToken,
      errors: {
        isError: (value): value is CompositionPersistenceError => value instanceof CompositionPersistenceError,
        create: operationError,
        rethrow,
      },
      rootLabel: "Composer compositions root",
      ownerLabel: "Composer",
      recordLabel: "composition",
      initializeOperation: "initialize",
    });
    return new FilesystemCompositionStore(
      filesystem,
      options.provideJsx,
      options.now ?? (() => new Date().toISOString()),
      options.readOnly === true,
    );
  }

  async list(): Promise<readonly CompositionSummary[]> {
    return this.replanningOnStalePlan(async () => {
      const closure = await this.readClosureForRead("list");
      const targetIds = closure.records.map((record) => record.id);
      const plans = await this.prepareDerivedOutputs("list", closure, targetIds);

      const summarize = (outputs: ReadonlyMap<string, CompositionDerivedOutputRecordOutcome>) => closure.records
        .map((record) => ({
          ...summarizeComposition(record),
          ...(outputs.get(record.id) === undefined ? {} : { derivedOutput: outputs.get(record.id) }),
        }))
        .sort(compareCompositionSummariesNewestFirst);
      const current = await this.currentOutputsWithoutLock("list", closure, plans, targetIds);
      if (current !== undefined) return summarize(current);
      return this.run("list", async () => {
        await this.assertClosureUnchanged("list", closure);
        return summarize(await this.applyDerivedOutputs("list", closure, plans, targetIds));
      });
    });
  }

  async get(id: string): Promise<CompositionLoadOutcome> {
    this.assertSafeId("get", id);
    return this.replanningOnStalePlan(async () => {
      const closure = await this.readClosureForRead("get");
      const target = closure.byId.get(id)?.outcome;
      if (target === undefined) {
        // The closure intentionally skips symlinks; a direct get must still
        // report a hostile canonical path rather than pretending it is absent.
        await this.run("get", () => this.readCanonical("get", id));
        return { status: "not-found", id };
      }
      if (target.status !== "loaded") return target;

      const targetIds = this.outputTargetsForGet(target.record, closure);
      const plans = await this.prepareDerivedOutputs("get", closure, targetIds);
      const withOutput = (outputs: ReadonlyMap<string, CompositionDerivedOutputRecordOutcome>) => ({
        ...target,
        ...(outputs.get(id) === undefined ? {} : { derivedOutput: outputs.get(id) }),
      });
      const current = await this.currentOutputsWithoutLock("get", closure, plans, targetIds);
      if (current !== undefined) return withOutput(current);
      return this.run("get", async () => {
        await this.assertClosureUnchanged("get", closure);
        return withOutput(await this.applyDerivedOutputs("get", closure, plans, targetIds));
      });
    });
  }

  /**
   * Derived output is planned OUTSIDE the mutation lock, because generating JSX
   * can need a round trip to the browser. Any canonical write that lands inside
   * that window makes `assertClosureUnchanged` reject the plan as a conflict —
   * and the Composer writes on every edit, so a read racing a save is ordinary.
   * Such a plan is stale, not wrong, so read the closure and plan again. Only a
   * closure that never holds still across these attempts is a real conflict.
   */
  private async replanningOnStalePlan<T>(attempt: () => Promise<T>): Promise<T> {
    for (let remaining = STALE_PLAN_ATTEMPTS; remaining > 1; remaining -= 1) {
      try {
        return await attempt();
      } catch (cause) {
        if (!(cause instanceof CompositionPersistenceError) || cause.code !== "conflict") throw cause;
      }
    }
    return attempt();
  }

  /**
   * Stores canonical JSON first and derived JSX second. Supplying `jsx`
   * preserves an already-generated exact production result; otherwise the
   * injected provider is called.
   */
  async put(record: CompositionRecord, jsx?: string): Promise<CompositionSaveOutcome> {
    const snapshot = this.detachedRecord(record);
    if (jsx !== undefined && typeof jsx !== "string") {
      throw operationError("put", "validation", "Generated JSX must be a string.");
    }
    return { canonical: { status: "saved" }, derived: await this.write([snapshot], jsx) };
  }

  /**
   * Stores the records of a new workspace. The output is planned once, for all
   * of them together, where a `put` for each would plan every output again.
   */
  async seed(records: readonly CompositionRecord[]): Promise<CompositionDerivedOutputOutcome> {
    const snapshots = records.map((record) => this.detachedRecord(record));
    if (new Set(snapshots.map(({ id }) => id)).size !== snapshots.length) {
      throw operationError("put", "validation", "A Composition seed must name each id once.");
    }
    // A consumer is checked against its stored template, so templates go first.
    const isTemplate = (record: CompositionRecord) => record.document.publication?.kind === "global-template";
    return this.write([...snapshots.filter(isTemplate), ...snapshots.filter((record) => !isTemplate(record))]);
  }

  private detachedRecord(record: CompositionRecord): CompositionRecord {
    const validation = validateCompositionRecord(record);
    if (!validation.ok) throw operationError("put", "validation", validation.issue.message);
    const snapshot = validateCompositionRecord(cloneJson(validation.record));
    if (!snapshot.ok) throw operationError("put", "validation", snapshot.issue.message);
    return snapshot.record;
  }

  private async write(records: readonly CompositionRecord[], jsx?: string): Promise<CompositionDerivedOutputOutcome> {
    const ids = records.map(({ id }) => id);
    const closure = await this.loadDependencyClosure("put", records);
    const targetIds = jsx === undefined ? closure.records.map((candidate) => candidate.id) : ids;
    const plans = jsx === undefined
      ? await this.prepareDerivedOutputs("put", closure, targetIds)
      : new Map(ids.map((id): [string, FilesystemDerivedOutputPlan] => [id, { status: "generated", code: jsx }]));

    return this.run("put", async () => {
      await this.assertClosureUnchanged("put", closure, new Set(ids));
      for (const record of records) {
        await this.assertBindingTransition(record);
        await this.filesystem.atomicReplace("put", this.jsonPath(record.id), `${JSON.stringify(record, null, 2)}\n`);
      }
      return this.summarizeDerivedOutputs(await this.applyDerivedOutputs("put", closure, plans, targetIds), targetIds);
    });
  }

  async delete(id: string): Promise<boolean> {
    const outcome = await this.deleteWithDependencyCheck(id);
    return outcome.status === "deleted";
  }

  /**
   * The root queue serializes every Composer-managed filesystem operation.
   * The binding scan deliberately happens inside that queue and immediately
   * before the source pair is removed, so normal UI saves cannot interleave a
   * new consumer between a helpful preflight and the destructive write.
   */
  async deleteWithDependencyCheck(id: string): Promise<CompositionDeleteOutcome> {
    this.assertSafeId("delete", id);
    return this.run("delete", async () => {
      const canonical = await this.readCanonical("delete", id);
      if (canonical === undefined) return { status: "not-found" };
      if (canonical.outcome.status !== "loaded") {
        throw operationError(
          "delete",
          "validation",
          `Canonical composition JSON is invalid for id "${id}"; no files were deleted.`,
        );
      }
      if (canonical.outcome.record.document.publication?.kind === "global-template") {
        const dependents = await this.findDependents("delete", id);
        if (dependents.length > 0) return { status: "blocked", dependents };
      }
      await this.deleteValidatedPair("delete", id, canonical.stats);
      return { status: "deleted" };
    });
  }

  /**
   * Clear only the source role after a final serialized dependency scan. JSX
   * is prepared and replaced before canonical JSON so an injected output
   * failure cannot detach the source record's publication metadata.
   */
  async unpublishWithDependencyCheck(id: string): Promise<CompositionUnpublishOutcome> {
    this.assertSafeId("put", id);
    return this.run("put", async () => {
      const canonical = await this.readCanonical("put", id);
      if (canonical === undefined) return { status: "not-found" };
      if (canonical.outcome.status !== "loaded") {
        throw operationError(
          "put",
          "validation",
          `Canonical composition JSON is invalid for id "${id}"; it was preserved.`,
        );
      }
      const source = canonical.outcome.record;
      if (source.document.publication === undefined) return { status: "not-published" };
      if (source.document.publication.kind === "global-template") {
        const dependents = await this.findDependents("put", id);
        if (dependents.length > 0) return { status: "blocked", dependents };
      }

      const document = cloneJson(source.document);
      delete document.publication;
      const next: CompositionRecord = {
        ...source,
        updatedAt: this.now(),
        document,
      };
      const validation = validateCompositionRecord(next);
      if (!validation.ok) throw operationError("put", "validation", validation.issue.message);
      const snapshot = cloneJson(validation.record);
      const productionJsx = await this.getProductionJsx("put", snapshot);
      await this.filesystem.atomicReplace("put", this.jsxPath(id), productionJsx);
      await this.filesystem.atomicReplace("put", this.jsonPath(id), `${JSON.stringify(snapshot, null, 2)}\n`, canonical.stats);
      return { status: "unpublished" };
    });
  }

  /**
   * A detach must not clear a binding in canonical JSON until its derived JSX
   * has been prepared and durably replaced. A later JSON replacement failure
   * can leave stale derived output, but preserves the old canonical binding;
   * the normal read repair will reconcile that artifact on retry.
   */
  async saveLifecycleRecord(record: CompositionRecord): Promise<void> {
    const snapshot = this.detachedRecord(record);
    const id = snapshot.id;
    const canonical = `${JSON.stringify(snapshot, null, 2)}\n`;

    await this.run("put", async () => {
      const current = await this.readCanonical("put", id);
      if (current === undefined) {
        throw operationError(
          "put",
          "blocked",
          `Canonical consumer "${id}" disappeared before its lifecycle update could be saved.`,
        );
      }
      if (current.outcome.status !== "loaded") {
        throw operationError(
          "put",
          "validation",
          `Canonical consumer "${id}" is invalid; its lifecycle update was not attempted.`,
        );
      }
      const productionJsx = await this.getProductionJsx("put", snapshot);
      await this.filesystem.atomicReplace("put", this.jsxPath(id), productionJsx);
      await this.filesystem.atomicReplace("put", this.jsonPath(id), canonical, current.stats);
    });
  }

  async clear(): Promise<void> {
    await this.run("clear", async () => {
      let entries;
      try {
        entries = await this.operations.readdir(this.realRoot, { withFileTypes: true });
        await this.filesystem.assertRoot("clear");
      } catch (cause) {
        rethrow("clear", "read-failed", "Could not inspect Composer composition files.", cause);
      }

      const records: Array<{ id: string; stats: Stats; record: CompositionRecord }> = [];
      for (const entry of entries.sort(compareNames)) {
        const match = OWNED_JSON_PATTERN.exec(entry.name);
        if (!match || entry.isSymbolicLink() || !entry.isFile()) continue;
        const id = match[1]!;
        const canonical = await this.readCanonical("clear", id);
        if (canonical === undefined) continue;
        if (canonical.outcome.status !== "loaded") {
          throw operationError(
            "clear",
            "validation",
            `Canonical composition JSON is invalid for id "${id}"; no files were deleted.`,
          );
        }
        records.push({ id, stats: canonical.stats, record: canonical.outcome.record });
      }

      for (const source of records) {
        if (source.record.document.publication?.kind !== "global-template") continue;
        const hasDependent = records.some((candidate) =>
          candidate.id !== source.id && candidate.record.document.binding?.sourceRecordId === source.id,
        );
        if (hasDependent) {
          throw operationError(
            "clear",
            "blocked",
            "Cannot clear Composer compositions while a Global template still has bound consumers. Detach or remove bindings individually first.",
          );
        }
      }

      for (const record of records) {
        const current = await this.readCanonical("clear", record.id);
        if (
          current === undefined ||
          current.outcome.status !== "loaded" ||
          !sameFile(current.stats, record.stats)
        ) {
          throw operationError(
            "clear",
            "blocked",
            `Canonical composition changed while clearing id "${record.id}"; remaining files were preserved.`,
          );
        }
        await this.deleteValidatedPair("clear", record.id, current.stats);
      }
    });
  }

  /**
   * Capture canonical records under the same root queue as atomic writes, so
   * managed saves cannot replace an inode between a snapshot's lstat and open.
   * Release the queue before derived-output planning: the provider may re-enter
   * list/get for a dependency, and holding the queue would deadlock that read.
   */
  private async loadDependencyClosure(
    operation: CompositionPersistenceOperation,
    replacing: readonly CompositionRecord[],
  ): Promise<DependencyClosure> {
    return this.run(operation, () => this.readDependencyClosure(operation, replacing));
  }

  /**
   * Reads stay available while another writer holds `.mutation.lock`: canonical
   * files change only by atomic rename, so a read needs the lock only when a
   * reviewed-edit journal says files may be half-applied and must be rolled
   * forward first. Taking the lock for every read made a tab opening during a
   * save fail either that save or its own open (#1198).
   */
  private async readClosureForRead(operation: CompositionPersistenceOperation): Promise<DependencyClosure> {
    return this.closureOf(await this.readFilesForRead(operation));
  }

  private async readFilesForRead(operation: CompositionPersistenceOperation): Promise<CanonicalFile[]> {
    const files = await this.filesystem.run(operation, async () =>
      await this.reviewedJournal().pending(operation) ? undefined : this.readCanonicalFiles(operation));
    return files ?? this.run(operation, () => this.readCanonicalFiles(operation));
  }

  /**
   * Report derived output without the lock when every artifact already matches
   * its plan. Any needed write, unreadable artifact or pending journal returns
   * undefined so the caller repairs under the lock.
   */
  private async currentOutputsWithoutLock(
    operation: CompositionPersistenceOperation,
    closure: DependencyClosure,
    plans: ReadonlyMap<string, FilesystemDerivedOutputPlan>,
    targetIds: readonly string[],
  ): Promise<Map<string, CompositionDerivedOutputRecordOutcome> | undefined> {
    return this.filesystem.run(operation, async () => {
      if (await this.reviewedJournal().pending(operation)) return undefined;
      const outcomes = new Map<string, CompositionDerivedOutputRecordOutcome>();
      for (const id of targetIds) {
        const plan = plans.get(id);
        if (plan === undefined) continue;
        if (plan.status === "blocked") {
          const present = await this.operations.lstat(this.jsxPath(id)).then(() => true, (cause: unknown) => errorCode(cause) !== "ENOENT");
          if (present) return undefined;
          outcomes.set(id, { recordId: id, status: "blocked", reason: plan.reason });
          continue;
        }
        const existing = await this.filesystem.readFileNoFollow(operation, this.jsxPath(id)).catch(() => undefined);
        if (existing?.text !== plan.code) return undefined;
        outcomes.set(id, { recordId: id, status: "current" });
      }
      await this.assertClosureUnchanged(operation, closure);
      return outcomes;
    });
  }

  private async readDependencyClosure(
    operation: CompositionPersistenceOperation,
    replacing?: readonly CompositionRecord[],
  ): Promise<DependencyClosure> {
    return this.closureOf(await this.readCanonicalFiles(operation), replacing);
  }

  private async readCanonicalFiles(operation: CompositionPersistenceOperation): Promise<CanonicalFile[]> {
    let directoryEntries;
    try {
      directoryEntries = await this.operations.readdir(this.realRoot, { withFileTypes: true });
    } catch (cause) {
      rethrow(operation, "read-failed", "Could not read Composer canonical records for output planning.", cause);
    }
    const ids = directoryEntries.sort(compareNames).flatMap((entry) => {
      const match = OWNED_JSON_PATTERN.exec(entry.name);
      return match && !entry.isSymbolicLink() && entry.isFile() ? [match[1]!] : [];
    });
    const files = await this.filesystem.readFilesNoFollow(operation, ids.map((id) => this.jsonPath(id)));
    return files.flatMap((file, index) => file === undefined ? [] : [{ id: ids[index]!, ...file }]);
  }

  private closureOf(files: readonly CanonicalFile[], replacing: readonly CompositionRecord[] = []): DependencyClosure {
    const entries: ClosureEntry[] = files.map((file) => ({ id: file.id, ...this.decodeCanonical(file) }));

    for (const record of replacing) {
      const index = entries.findIndex((entry) => entry.id === record.id);
      const replacement: ClosureEntry = {
        id: record.id,
        outcome: { status: "loaded", record: cloneJson(record) },
        stats: entries[index]?.stats,
      };
      if (index === -1) entries.push(replacement);
      else entries[index] = replacement;
    }

    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const records = entries
      .map((entry) => entry.outcome)
      .filter((outcome): outcome is Extract<CompositionLoadOutcome, { status: "loaded" }> => outcome.status === "loaded")
      .map((outcome) => cloneJson(outcome.record));
    return { entries, byId, records };
  }

  private async assertClosureUnchanged(
    operation: CompositionPersistenceOperation,
    closure: DependencyClosure,
    mutableIds: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    let directoryEntries;
    try {
      directoryEntries = await this.operations.readdir(this.realRoot, { withFileTypes: true });
    } catch (cause) {
      rethrow(operation, "read-failed", "Could not verify Composer canonical records before writing derived output.", cause);
    }
    const knownIds = new Set(closure.entries.map((entry) => entry.id));
    for (const directoryEntry of directoryEntries) {
      const match = OWNED_JSON_PATTERN.exec(directoryEntry.name);
      if (!match || directoryEntry.isSymbolicLink() || !directoryEntry.isFile()) continue;
      if (!knownIds.has(match[1]!)) {
        throw operationError(
          operation,
          "conflict",
          `Canonical composition appeared while derived output was being planned: ${match[1]}. Retry the operation.`,
        );
      }
    }
    for (const entry of closure.entries) {
      if (mutableIds.has(entry.id)) continue;
      const current = await this.operations.lstat(this.jsonPath(entry.id)).catch((cause: unknown) => {
        if (errorCode(cause) === "ENOENT") return undefined;
        throw cause;
      });
      const known = entry.stats;
      if (
        (known === undefined && current !== undefined)
        || (known !== undefined && (
          current === undefined
          || current.isSymbolicLink()
          || !current.isFile()
          || !sameFile(current, known)
        ))
      ) {
        throw operationError(
          operation,
          "conflict",
          `Canonical composition changed while derived output was being planned: ${entry.id}. Retry the operation.`,
        );
      }
    }
    await this.filesystem.assertRoot(operation);
  }

  private async assertBindingTransition(next: CompositionRecord): Promise<void> {
    const binding = next.document.binding;
    if (binding === undefined) return;

    const previous = await this.readCanonical("put", next.id);
    if (previous !== undefined && previous.outcome.status !== "loaded") {
      throw operationError("put", "validation", "The existing consumer record is invalid and cannot change bindings safely.");
    }
    const priorBinding = previous?.outcome.status === "loaded" ? previous.outcome.record.document.binding : undefined;
    if (
      priorBinding?.sourceRecordId === binding.sourceRecordId
      && priorBinding.outletId === binding.outletId
    ) {
      return;
    }
    if (binding.sourceRecordId === next.id) {
      throw operationError("put", "conflict", "A Composition cannot bind to itself as a Global template.");
    }

    const source = await this.readCanonical("put", binding.sourceRecordId);
    if (source === undefined) {
      throw operationError("put", "conflict", "The selected Global template is no longer available.");
    }
    if (
      source.outcome.status !== "loaded"
      || source.outcome.record.document.binding !== undefined
      || source.outcome.record.document.publication?.kind !== "global-template"
      || source.outcome.record.document.publication.outlet.id !== binding.outletId
    ) {
      throw operationError("put", "conflict", "The selected Global template changed before this consumer could be saved.");
    }
  }

  private outputTargetsForGet(record: CompositionRecord, closure: DependencyClosure): string[] {
    const ids = new Set<string>();
    const binding = record.document.binding;
    if (binding !== undefined) ids.add(binding.sourceRecordId);
    ids.add(record.id);
    // A missing source cannot be included in `records`, but its not-found
    // outcome still reaches the pure planner through `sourceOutcomes`.
    return [...ids].filter((id) => id === record.id || closure.byId.has(id));
  }

  private makeOutputRequest(
    closure: DependencyClosure,
    targetIds: readonly string[],
  ): FilesystemDerivedOutputRequest {
    return {
      records: closure.records.map((record) => cloneJson(record)),
      sourceOutcomes: closure.entries.map((entry) => ({
        id: entry.id,
        outcome: cloneJson(entry.outcome),
      })),
      targetIds: [...targetIds],
    };
  }

  private async prepareDerivedOutputs(
    operation: CompositionPersistenceOperation,
    closure: DependencyClosure,
    targetIds: readonly string[],
  ): Promise<Map<string, FilesystemDerivedOutputPlan>> {
    const request = this.makeOutputRequest(closure, targetIds);
    const records = new Map(closure.records.map((record) => [record.id, record]));
    const plans = new Map<string, FilesystemDerivedOutputPlan>();
    for (const id of targetIds) {
      const record = records.get(id);
      if (record === undefined) continue;
      let supplied: string | FilesystemDerivedOutputPlan;
      try {
        supplied = await this.provideJsx(cloneJson(record), request);
      } catch (cause) {
        rethrow(
          operation,
          "write-failed",
          `Could not obtain derived output for composition "${record.id}".`,
          cause,
        );
      }
      if (typeof supplied === "string") {
        plans.set(id, { status: "generated", code: supplied });
      } else if (supplied.status === "generated" && typeof supplied.code === "string") {
        plans.set(id, { status: "generated", code: supplied.code });
      } else if (supplied.status === "blocked" && typeof supplied.reason === "string" && supplied.reason.trim() !== "") {
        plans.set(id, { status: "blocked", reason: supplied.reason });
      } else {
        throw operationError(
          operation,
          "write-failed",
          `Derived-output planner returned an invalid result for composition "${record.id}".`,
        );
      }
    }
    return plans;
  }

  private orderedOutputIds(
    targetIds: readonly string[],
    closure: DependencyClosure,
  ): readonly string[] {
    const position = new Map(targetIds.map((id, index) => [id, index]));
    return [...targetIds].sort((a, b) => {
      const aRecord = closure.records.find((record) => record.id === a);
      const bRecord = closure.records.find((record) => record.id === b);
      const aConsumer = aRecord?.document.binding !== undefined;
      const bConsumer = bRecord?.document.binding !== undefined;
      if (aConsumer !== bConsumer) return aConsumer ? 1 : -1;
      return (position.get(a) ?? 0) - (position.get(b) ?? 0);
    });
  }

  private async applyDerivedOutputs(
    operation: CompositionPersistenceOperation,
    closure: DependencyClosure,
    plans: ReadonlyMap<string, FilesystemDerivedOutputPlan>,
    targetIds: readonly string[],
  ): Promise<Map<string, CompositionDerivedOutputRecordOutcome>> {
    const outcomes = new Map<string, CompositionDerivedOutputRecordOutcome>();
    for (const id of this.orderedOutputIds(targetIds, closure)) {
      const plan = plans.get(id);
      if (plan === undefined) continue;
      const path = this.jsxPath(id);
      if (plan.status === "blocked") {
        outcomes.set(id, await this.blockDerivedOutput(operation, id, path, plan.reason));
        continue;
      }

      try {
        const existing = await this.filesystem.readFileNoFollow(operation, path);
        if (existing?.text === plan.code) {
          outcomes.set(id, { recordId: id, status: "current" });
          continue;
        }
        await this.filesystem.atomicReplace(operation, path, plan.code);
        outcomes.set(id, { recordId: id, status: "repaired" });
      } catch (cause) {
        const reason = `Generated output could not be written: ${cause instanceof Error ? cause.message : "unknown filesystem error"}`;
        outcomes.set(id, await this.blockDerivedOutput(operation, id, path, reason));
      }
    }
    return outcomes;
  }

  private async blockDerivedOutput(
    operation: CompositionPersistenceOperation,
    id: string,
    path: string,
    reason: string,
  ): Promise<CompositionDerivedOutputRecordOutcome> {
    try {
      const existing = await this.operations.lstat(path);
      if (existing.isSymbolicLink() || !existing.isFile()) {
        return {
          recordId: id,
          status: "blocked",
          reason,
          staleArtifact: `Generated artifact could not be removed because ${basename(path)} is not a regular file.`,
        };
      }
      await this.operations.unlink(path);
      await this.filesystem.assertRoot(operation);
      return { recordId: id, status: "blocked", reason };
    } catch (cause) {
      if (errorCode(cause) === "ENOENT") return { recordId: id, status: "blocked", reason };
      return {
        recordId: id,
        status: "blocked",
        reason,
        staleArtifact: `Generated artifact could not be removed: ${cause instanceof Error ? cause.message : "unknown filesystem error"}`,
      };
    }
  }

  private summarizeDerivedOutputs(
    outputs: ReadonlyMap<string, CompositionDerivedOutputRecordOutcome>,
    targetIds: readonly string[],
  ): CompositionDerivedOutputOutcome {
    const records = targetIds
      .map((id) => outputs.get(id))
      .filter((outcome): outcome is CompositionDerivedOutputRecordOutcome => outcome !== undefined);
    const status = records.some((outcome) => outcome.status === "blocked")
      ? "blocked"
      : records.some((outcome) => outcome.status === "repaired")
        ? "repaired"
        : "current";
    return { status, records };
  }

  private async run<T>(
    operation: CompositionPersistenceOperation,
    task: () => Promise<T>,
  ): Promise<T> {
    if (this.readOnly) throw operationError(operation, "blocked", "Read-only inspection cannot write compositions or recover a pending edit.");
    return this.filesystem.run(operation, () => withMutationLock(this.filesystem, operation, { now: this.now }, async () => {
      await this.reviewedJournal().recover(operation);
      return task();
    }));
  }

  private reviewedJournal(): ReviewedEditJournal {
    return new ReviewedEditJournal(this.filesystem);
  }

  /** Complete a reviewed edit that an interrupted writer left prepared. Takes the writer lock only when there is one. */
  async recoverReviewedEdit(): Promise<void> {
    const pending = await this.filesystem.run("list", () => this.reviewedJournal().pending("list"));
    if (pending) await this.run("list", async () => undefined);
  }

  async reviewedEditReceipt<T extends object = Record<string, unknown>>(operationId: string): Promise<T | undefined> {
    return this.run("get", () => this.reviewedJournal().receipt<T>("get", operationId));
  }

  async recordReviewedEditRefusal<T extends object>(operationId: string, planDigest: string, receipt: T): Promise<T> {
    return this.run("put", () => this.reviewedJournal().recordRefusal("put", operationId, planDigest, receipt));
  }

  async commitReviewedEdit<T extends object>(input: ReviewedCompositionEdit<T>, recheck?: (snapshot: { mutationToken: string; records: readonly CompositionRecord[] }) => Promise<void>): Promise<T> {
    // Detach caller-owned objects before waiting for the writer queue.
    const edit = cloneJson(input);
    return this.run("put", async () => {
      const journal = this.reviewedJournal();
      const prior = await journal.matchingReceipt<T>("put", edit.operationId, edit.planDigest);
      if (prior !== undefined) return prior;
      const { mutationToken, records } = this.fingerprint("put", await this.readDependencyClosure("put"));
      if (mutationToken !== edit.expectedSnapshotToken) throw operationError("put", "conflict", "Composition snapshot changed after review.");
      for (const { candidate } of edit.changes ?? []) {
        const valid = validateCompositionRecord(candidate);
        if (!valid.ok) throw operationError("put", "validation", valid.issue.message);
        await this.assertBindingTransition(candidate);
      }
      await recheck?.({ mutationToken, records: cloneJson(records) });
      return journal.commit("put", edit);
    });
  }

  private async findDependents(
    operation: "delete" | "put",
    sourceRecordId: string,
  ): Promise<CompositionDependent[]> {
    let entries;
    try {
      entries = await this.operations.readdir(this.realRoot, { withFileTypes: true });
      await this.filesystem.assertRoot(operation);
    } catch (cause) {
      rethrow(operation, "read-failed", "Could not inspect Composition bindings before source mutation.", cause);
    }

    const dependents: CompositionDependent[] = [];
    for (const entry of entries.sort(compareNames)) {
      const match = OWNED_JSON_PATTERN.exec(entry.name);
      if (!match || entry.isSymbolicLink() || !entry.isFile() || match[1] === sourceRecordId) continue;
      const canonical = await this.readCanonical(operation, match[1]!);
      if (canonical === undefined) continue;
      if (canonical.outcome.status !== "loaded") {
        throw operationError(
          operation,
          "validation",
          `Canonical composition JSON is invalid for id "${match[1]}"; source mutation was not attempted.`,
        );
      }
      const binding = canonical.outcome.record.document.binding;
      if (binding?.sourceRecordId !== sourceRecordId) continue;
      dependents.push({ summary: summarizeComposition(canonical.outcome.record), binding: cloneJson(binding) });
    }
    return dependents.sort((a, b) => compareCompositionSummariesNewestFirst(a.summary, b.summary));
  }

  private assertSafeId(operation: CompositionPersistenceOperation, id: string): void {
    if (!isSafeCompositionRecordId(id)) {
      throw operationError(
        operation,
        "validation",
        `Composition id is not a stable path-safe id: ${JSON.stringify(id)}`,
      );
    }
  }

  private jsonPath(id: string): string {
    return this.filesystem.ownedPath(`composition-${id}${JSON_SUFFIX}`);
  }

  private jsxPath(id: string): string {
    return this.filesystem.ownedPath(`composition-${id}${JSX_SUFFIX}`);
  }

  private async readCanonical(
    operation: CompositionPersistenceOperation,
    expectedId: string,
  ): Promise<CanonicalResult | undefined> {
    const file = await this.filesystem.readFileNoFollow(operation, this.jsonPath(expectedId));
    return file === undefined ? undefined : this.decodeCanonical({ id: expectedId, ...file });
  }

  private decodeCanonical(file: CanonicalFile): CanonicalResult {
    let raw: unknown;
    try {
      raw = JSON.parse(file.text);
    } catch {
      return {
        stats: file.stats,
        outcome: {
          status: "invalid",
          issue: { code: "invalid-record", message: "Canonical composition file is not valid JSON." },
          raw: file.text,
        },
      };
    }

    const outcome = loadCompositionRecord(raw);
    if (outcome.status === "loaded" && outcome.record.id !== file.id) {
      return {
        stats: file.stats,
        outcome: {
          status: "invalid",
          issue: {
            code: "invalid-record",
            message: "Canonical composition record id does not match its derived filename.",
          },
          raw,
        },
      };
    }
    return { outcome, stats: file.stats };
  }

  private async getProductionJsx(
    operation: CompositionPersistenceOperation,
    record: CompositionRecord,
  ): Promise<string> {
    try {
      const supplied = await this.provideJsx(cloneJson(record), {
        records: [cloneJson(record)],
        sourceOutcomes: [{ id: record.id, outcome: { status: "loaded", record: cloneJson(record) } }],
        targetIds: [record.id],
      });
      if (typeof supplied === "string") return supplied;
      if (supplied.status === "generated") return supplied.code;
      throw new TypeError(supplied.reason);
    } catch (cause) {
      rethrow(
        operation,
        "write-failed",
        `Could not obtain production JSX for composition "${record.id}".`,
        cause,
      );
    }
  }

  private async deleteValidatedPair(
    operation: "delete" | "clear",
    id: string,
    canonicalStats: Stats,
  ): Promise<void> {
    await this.filesystem.deleteValidatedPair(
      operation,
      id,
      this.jsonPath(id),
      this.jsxPath(id),
      canonicalStats,
    );
  }
}

export function createFilesystemCompositionStore(
  options: FilesystemCompositionStoreOptions,
): Promise<FilesystemCompositionStore> {
  return FilesystemCompositionStore.create(options);
}
