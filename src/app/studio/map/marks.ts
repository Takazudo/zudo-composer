// Color marks: what a reviewer notes about a page at a glance. They live in this
// browser only, and go along as context when page requests are copied.
// The legend of colored marks follows zudo-website-planner (marks/) at Takazudo/zudo-website-planner@438e9e3a.

export const MARK_COLORS = ["red", "yellow", "green", "blue", "gray"] as const;
export type MarkColor = (typeof MARK_COLORS)[number];

export interface MarkDefinition {
  readonly color: MarkColor;
  readonly label: string;
}

export const DEFAULT_LEGEND: readonly MarkDefinition[] = [
  { color: "red", label: "Content missing" },
  { color: "yellow", label: "Check details" },
  { color: "green", label: "Ready" },
  { color: "blue", label: "Custom layout" },
  { color: "gray", label: "Later" },
];

export interface MarkState {
  readonly legend: readonly MarkDefinition[];
  /** Marks per page, in legend order. Pages without marks are absent. */
  readonly pages: Readonly<Record<string, readonly MarkColor[]>>;
}

export const EMPTY_MARKS: MarkState = { legend: DEFAULT_LEGEND, pages: {} };

/** Adds or removes one mark on a page, keeping legend order. */
export function toggleMark(state: MarkState, page: string, color: MarkColor): MarkState {
  const current = state.pages[page] ?? [];
  const next = current.includes(color) ? current.filter((item) => item !== color) : MARK_COLORS.filter((item) => item === color || current.includes(item));
  const pages = { ...state.pages };
  if (next.length) pages[page] = next;
  else delete pages[page];
  return { ...state, pages };
}

export function renameMark(state: MarkState, color: MarkColor, label: string): MarkState {
  const text = label.trim();
  if (!text) return state;
  return { ...state, legend: state.legend.map((item) => item.color === color ? { color, label: text } : item) };
}

export function markLabel(state: MarkState, color: MarkColor): string {
  return state.legend.find((item) => item.color === color)?.label ?? color;
}

const STORAGE_PREFIX = "zudo-composer:structure-marks:";

export function readMarks(storage: Pick<Storage, "getItem"> | undefined, key: string): MarkState {
  try {
    const raw = storage?.getItem(STORAGE_PREFIX + key);
    if (!raw) return EMPTY_MARKS;
    const value = JSON.parse(raw) as { legend?: unknown; pages?: unknown };
    const stored = Array.isArray(value.legend) ? value.legend : [];
    const legend = DEFAULT_LEGEND.map((item) => {
      const found = stored.find((row: unknown) => row && typeof row === "object" && (row as MarkDefinition).color === item.color) as Partial<MarkDefinition> | undefined;
      return typeof found?.label === "string" && found.label.trim() ? { color: item.color, label: found.label.trim().slice(0, 60) } : item;
    });
    const pages: Record<string, MarkColor[]> = {};
    if (value.pages && typeof value.pages === "object") {
      for (const [page, marks] of Object.entries(value.pages as Record<string, unknown>)) {
        const valid = Array.isArray(marks) ? MARK_COLORS.filter((color) => marks.includes(color)) : [];
        if (valid.length) pages[page] = valid;
      }
    }
    return { legend, pages };
  } catch {
    return EMPTY_MARKS;
  }
}

export function writeMarks(storage: Pick<Storage, "setItem" | "removeItem"> | undefined, key: string, state: MarkState): void {
  try {
    const custom = state.legend.some((item, index) => item.label !== DEFAULT_LEGEND[index]?.label);
    if (!Object.keys(state.pages).length && !custom) storage?.removeItem(STORAGE_PREFIX + key);
    else storage?.setItem(STORAGE_PREFIX + key, JSON.stringify(state));
  } catch { /* Blocked storage keeps the marks as long as the tab. */ }
}
