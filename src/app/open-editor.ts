import type { AppProps } from "../App";
import { mountOwned, type OwnedRoot } from "../runtime";

/** Waits for a part of the editor that is a file of its own, and says in words when that file does not arrive. */
export async function loadPart<T>(part: Promise<T>): Promise<T> {
  try { return await part; } catch (cause) {
    throw new Error("Part of the editor did not load. Check your connection, then try again.", { cause });
  }
}

/**
 * Opens the editor in `root`: says at once that it is opening, loads its code and what `prepare` answers side by side,
 * and says why when it cannot open.
 */
export async function openEditor(root: Element, prepare: () => Promise<AppProps>): Promise<void> {
  const opening = loadPart(import("./opening"));
  const editor = Promise.all([loadPart(import("../App")), prepare()]);
  // It is waited for only after the message stands; a failure until then is not an unhandled one.
  editor.catch(() => undefined);
  let shown: OwnedRoot | undefined;
  try {
    shown = (await opening).showOpening(root);
    const [{ App }, props] = await editor;
    shown.stop();
    shown = mountOwned(App, { ...props }, { parent: root, name: "App" });
    if (!shown.handle) throw new Error("The editor did not start. Reload this page to try again.");
  } catch (cause) {
    shown?.stop();
    const problem = cause instanceof Error ? cause.message : "Reload this page to try again.";
    await opening.then(({ showOpening }) => showOpening(root, problem), () => { root.textContent = problem; });
    throw cause;
  }
}
