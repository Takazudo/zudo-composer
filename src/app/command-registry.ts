// Actions a view offers to the Ctrl+K palette, beside its destinations.
// Registering where the action lives follows zudo-website-planner (commands/command-state.ts) at Takazudo/zudo-website-planner@438e9e3a.

import { signal, type ReadonlySignal } from "@takazudo/zfb/zudo-react";

export interface PaletteCommand {
  /** Stable id, e.g. `sitemap.fit`. A later registration with the same id replaces the earlier one. */
  readonly id: string;
  readonly label: string;
  /** Shown beside the label, e.g. the view the action belongs to. */
  readonly group: string;
  /** Extra English words the palette search matches. */
  readonly keywords?: readonly string[];
  /** Why the action cannot run now, or null when it can. Read reactively by the palette. */
  readonly disabledReason?: () => string | null;
  readonly run: () => void;
}

const registered = signal<readonly PaletteCommand[]>([]);

export const paletteCommands: ReadonlySignal<readonly PaletteCommand[]> = registered;

/** Adds commands until the returned function is called; call it when the view that owns them leaves. */
export function registerCommands(commands: readonly PaletteCommand[]): () => void {
  const ids = new Set(commands.map((command) => command.id));
  registered.value = [...registered.value.filter((command) => !ids.has(command.id)), ...commands];
  return () => {
    registered.value = registered.value.filter((command) => !commands.includes(command));
  };
}

export function commandMatches(command: PaletteCommand, query: string): boolean {
  const search = query.trim().toLocaleLowerCase();
  if (!search) return true;
  return [command.label, command.group, ...(command.keywords ?? [])].some((text) => text.toLocaleLowerCase().includes(search));
}
