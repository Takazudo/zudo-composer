import type { AppProps } from "../App";
import { mountOwned, type OwnedRoot } from "../runtime";
import { defaultEditorLabels, type EditorLabels } from "./editor-locale";

/** Waits for a part of the editor that is a file of its own, and says in words when that file does not arrive. */
export async function loadPart<T>(part: Promise<T>, labels: EditorLabels = defaultEditorLabels): Promise<T> {
  try { return await part; } catch (cause) {
    throw new Error(labels.partFailed, { cause });
  }
}

type OpeningTarget = Element | { readonly root: Element; readonly labels: EditorLabels };
type LoadPart = <T>(part: Promise<T>) => Promise<T>;

/**
 * Opens the editor in `root`: says at once that it is opening, loads its code and what `prepare` answers side by side,
 * and says why when it cannot open.
 */
export async function openEditor(target: OpeningTarget, prepare: (load: LoadPart) => Promise<AppProps>): Promise<void> {
  const { root, labels: supplied } = "ownerDocument" in target ? { root: target, labels: undefined } : target;
  const labels = supplied ?? defaultEditorLabels;
  const load: LoadPart = (part) => loadPart(part, labels);
  const opening = load(import("./opening"));
  const editor = Promise.all([load(import("../App")), prepare(load)]);
  // It is waited for only after the message stands; a failure until then is not an unhandled one.
  editor.catch(() => undefined);
  let shown: OwnedRoot | undefined;
  try {
    shown = (await opening).showOpening(root, labels);
    const [{ App }, props] = await editor;
    shown.stop();
    const appProps = { ...props, ...(supplied ? { labels } : {}) } satisfies AppProps & { readonly labels?: EditorLabels };
    shown = mountOwned(App, appProps, { parent: root, name: "App" });
    if (!shown.handle) throw new Error(labels.startFailed);
  } catch (cause) {
    shown?.stop();
    const problem = cause instanceof Error ? cause.message : labels.reload;
    await opening.then(({ showOpening }) => showOpening(root, labels, problem), () => { root.textContent = problem; });
    throw cause;
  }
}
