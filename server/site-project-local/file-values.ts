import { createHash } from "node:crypto";
import { constants, lstatSync, type BigIntStats } from "node:fs";
import { readFile } from "node:fs/promises";

interface Remembered { signature: string; value: unknown }

// Process-wide, so every evaluated copy of this module shares one memory.
const memoryKey = Symbol.for("zudo-composer.file-values.v1");
const processState = globalThis as typeof globalThis & { [key: symbol]: Map<string, Remembered> | undefined };
const MAX_REMEMBERED = 20_000;
/**
 * File systems stamp changes with a coarse clock, so two quick writes can share
 * one timestamp. A file that changed this recently is read again every time.
 */
const SETTLED_MS = 2_000;
const NO_FOLLOW = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

export class FileChangedError extends Error {}

/** Every write, rename, replacement or mode change alters at least one of these. */
export function fileSignature(stats: BigIntStats): string {
  return `${stats.dev}:${stats.ino}:${stats.mode}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`;
}

export const isSettled = (stats: BigIntStats, at: number): boolean => Number(stats.ctimeNs / 1_000_000n) <= at - SETTLED_MS;

function regularFile(path: string): BigIntStats {
  const stats = lstatSync(path, { bigint: true });
  if (!stats.isFile()) throw new FileChangedError(`${path} is not a regular file.`);
  return stats;
}

/** The state of these files together, or undefined unless all of them were settled at that time. */
export function filesState(paths: readonly string[], at: number): string | undefined {
  const stats = paths.map(regularFile);
  return stats.every((entry) => isSettled(entry, at)) ? stats.map((entry, index) => `${paths[index]} ${fileSignature(entry)}`).join("\n") : undefined;
}

/**
 * A value derived from the bytes of these regular files and nothing else. It is
 * remembered under `kind` until the kernel state of one of them changes, so
 * asking again costs one `lstat` each. A file that changes while it is read is
 * refused.
 */
export async function filesValue<T>(paths: readonly string[], kind: string, derive: (contents: readonly Buffer[]) => T | Promise<T>): Promise<T> {
  const memory = processState[memoryKey] ??= new Map<string, Remembered>();
  const key = [kind, ...paths].join("\0");
  const before = paths.map(regularFile);
  const signature = before.map(fileSignature).join(" ");
  const readAt = Date.now();
  const known = memory.get(key);
  if (known?.signature === signature) return known.value as T;
  const contents = await Promise.all(paths.map((path) => readFile(path, { flag: NO_FOLLOW })));
  paths.forEach((path, index) => {
    if (fileSignature(regularFile(path)) !== fileSignature(before[index]!)) throw new FileChangedError(`${path} changed while it was read.`);
  });
  const value = await derive(contents);
  memory.delete(key);
  if (before.every((stats) => isSettled(stats, readAt))) {
    memory.set(key, { signature, value });
    if (memory.size > MAX_REMEMBERED) memory.delete(memory.keys().next().value!);
  }
  return value;
}

export function fileValue<T>(path: string, kind: string, derive: (bytes: Buffer) => T | Promise<T>): Promise<T> {
  return filesValue([path], kind, ([bytes]) => derive(bytes!));
}

/** Forgets the values of this kind that belong to any other file. */
export function retainFileValues(kind: string, paths: ReadonlySet<string>): void {
  const memory = processState[memoryKey];
  const prefix = `${kind}\0`;
  for (const key of memory?.keys() ?? []) if (key.startsWith(prefix) && !paths.has(key.slice(prefix.length))) memory!.delete(key);
}

export function fileDigest(path: string): Promise<string> {
  return fileValue(path, "sha256", (bytes) => createHash("sha256").update(bytes).digest("hex"));
}
