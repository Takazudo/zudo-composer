// Files on their way into the library. They go one after another and keep
// going while another part of the editor is open. A file that was refused stays
// listed until it is tried again or dismissed.

import { batch, signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import type { AssetRecord } from "../../../assets";
import { AssetLibraryError, type AssetFile } from "../../../features/assets/library";

export interface FailedUpload {
  readonly id: number;
  readonly name: string;
  readonly reason: string;
  /** Not when it may have been saved, nor when the file itself was refused. */
  readonly again: boolean;
}

export interface UploadQueue {
  /** Which file of how many is being saved. */
  readonly progress: ReadonlySignal<{ readonly at: number; readonly of: number } | null>;
  readonly failed: ReadonlySignal<readonly FailedUpload[]>;
  add(files: readonly AssetFile[], folderId: string | null): void;
  retry(id: number): void;
  dismiss(id: number): void;
  /** Settles once nothing is on its way. */
  idle(): Promise<void>;
}

export interface UploadQueueOptions {
  upload(file: AssetFile, folderId: string | null): Promise<AssetRecord>;
  /** Runs before the first file is sent, so whoever warns about unfinished work knows of it. */
  onStart?(): void;
  /** What one run of the queue brought in, and why the last file that failed did. */
  onDone?(added: readonly AssetRecord[], failure: string | null): void;
}

const FINAL: ReadonlySet<string> = new Set(["validation", "commit-uncertain", "committed-stale"]);

export function createUploadQueue({ upload, onStart, onDone }: UploadQueueOptions): UploadQueue {
  interface Waiting { readonly id: number; readonly file: AssetFile; readonly folderId: string | null }
  const progress = signal<{ at: number; of: number } | null>(null);
  const failed = signal<readonly FailedUpload[]>([]);
  const refused = new Map<number, Waiting>();
  const waiting: Waiting[] = [];
  let ids = 0;
  let running: Promise<void> | null = null;

  const run = async () => {
    const added: AssetRecord[] = [];
    let failure: string | null = null;
    for (let at = 1, next = waiting.shift(); next; at += 1, next = waiting.shift()) {
      const item = next;
      progress.value = { at, of: at + waiting.length };
      try { added.push(await upload(item.file, item.folderId)); }
      catch (cause) {
        const reason = cause instanceof Error ? cause.message : "It did not work. Try again.";
        const again = !(cause instanceof AssetLibraryError && FINAL.has(cause.code));
        if (again) refused.set(item.id, item);
        failure = reason;
        failed.value = [...failed.value, { id: item.id, name: item.file.name, reason, again }];
      }
    }
    running = null;
    batch(() => { progress.value = null; onDone?.(added, failure); });
  };
  const send = (items: readonly Waiting[]) => {
    if (items.length === 0) return;
    waiting.push(...items);
    const at = progress.value?.at ?? 1;
    if (running) { progress.value = { at, of: at + waiting.length }; return; }
    progress.value = { at, of: waiting.length };
    running = Promise.resolve().then(run);
    onStart?.();
  };
  const drop = (id: number) => { refused.delete(id); failed.value = failed.value.filter((item) => item.id !== id); };
  return {
    progress,
    failed,
    add: (files, folderId) => send(files.map((file) => ({ id: ++ids, file, folderId }))),
    retry(id) {
      const item = refused.get(id);
      drop(id);
      if (item) send([item]);
    },
    dismiss: drop,
    async idle() { while (running) await running; },
  };
}
