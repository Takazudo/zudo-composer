/** How long a calculation may hold the page before the person at work notices. */
const SLICE_MS = 10;

type Scheduler = { readonly yield?: () => Promise<void> };
const nextTask = (): Promise<void> => (globalThis as { scheduler?: Scheduler }).scheduler?.yield?.() ?? new Promise((resolve) => { setTimeout(resolve); });

/** For a long calculation on the main thread: awaited often, it lets the browser answer typing and clicks in between. */
export function createPauses(): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (document.hidden || performance.now() - since < SLICE_MS) return;
    await nextTask();
    since = performance.now();
  };
}
