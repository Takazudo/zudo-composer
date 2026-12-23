// Adapted from Takeshi Takatsudo’s qualified search in #1035 (a4d07c22).
import { computed, For, getScope, Show, signal, type Ref } from "@takazudo/zfb/zudo-react";
import { Dialog } from "../components/overlay";
import { Input } from "../components/ui";
import { type MaybeSignal, read } from "../components/reactive";
import { RAIL_ITEMS } from "./rail";
import { formatIntent } from "./route-intents";
import type { NavigationModel } from "./navigation-preferences";
import type { WorkspaceRecent, WorkspaceSummary } from "./workspace-summary";
import { commandMatches, paletteCommands } from "./command-registry";

export const sourceDestinations = ["sitemapper", "content", "assets", "composer"].map(id => {
  const item = RAIL_ITEMS.find(item => item.id === id)!;
  return { ...item, label: id === "sitemapper" ? "Sitemap" : item.label };
});

interface Props {
  open: MaybeSignal<boolean>;
  summary: MaybeSignal<WorkspaceSummary | undefined>;
  models: MaybeSignal<readonly NavigationModel[]>;
  close: () => void;
  navigate: (href: string) => void;
}

export function WorkspaceSearch({ open, summary, models, close, navigate }: Props) {
  const input: Ref<HTMLInputElement> = { current: null };
  const query = signal("");
  getScope().effect(() => { if (!read(open)) query.value = ""; });
  const recent = signal<WorkspaceRecent | null>(null);
  const failed = signal(false);
  getScope().effect(() => {
    if (!read(open)) return;
    const source = read(summary);
    let active = true;
    recent.value = null;
    failed.value = !source;
    void source?.recent(50).then((result) => { if (active) recent.value = result; })
      .catch(() => { if (active) failed.value = true; });
    return () => { active = false; };
  });
  const matches = computed(() => {
    const search = query.value.trim().toLocaleLowerCase();
    const destinations = [
      ...[...sourceDestinations, ...RAIL_ITEMS.filter(item => item.id === "mapping" || item.id === "review")].map(({ label, href }) => ({ label, href, kind: "Workspace" })),
      ...read(models).flatMap(({ label, providerId, modelId, views }) => {
        const target = { route: "content", providerId, modelId } as const;
        return [
          { label, href: formatIntent(target), kind: providerId },
          ...views.map((view) => ({ label: view.label, href: formatIntent({ ...target, viewId: view.id }), kind: label })),
        ];
      }),
      ...(recent.value?.records ?? []),
    ];
    const seen = new Set<string>();
    return destinations.filter(({ label, href, kind }) => {
      if (seen.has(href) || ![label, kind, href].some((text) => text.toLocaleLowerCase().includes(search))) return false;
      seen.add(href);
      return true;
    });
  });
  const actions = computed(() => paletteCommands.value.filter((command) => commandMatches(command, query.value))
    .map((command) => ({ command, reason: command.disabledReason?.() ?? null })));
  const choose = (href: string) => { close(); navigate(href); };
  const runAction = (run: () => void) => { close(); run(); };
  return (
    <Dialog open={open} title="Go to" initialFocusRef={input} onClose={close}>
      <Input elementRef={input} type="search" modelValue={query} aria-label="Search destinations"
        placeholder="Sections, models, saved views and recent work"
        on:keydown={(event) => {
          if (event.isComposing || event.keyCode === 229 || event.key !== "Enter") return;
          const first = matches.value[0];
          const action = actions.value.find((item) => item.reason === null);
          if (first) { event.preventDefault(); choose(first.href); }
          else if (action) { event.preventDefault(); runAction(action.command.run); }
        }} />
      <p role="status">{computed(() => failed.value || recent.value?.unavailable.length
        ? "Some recent work is unavailable."
        : !recent.value ? "Loading recent work…" : matches.value.length || actions.value.length ? "" : "No matching destinations.")}</p>
      <Show when={computed(() => actions.value.length > 0)}>{() =>
        <ul class="cms-destinations" aria-label="Actions">
          <For each={actions} by={(item) => item.command.id + "\u0000" + (item.reason ?? "")}>{(entry) => { const { command, reason } = entry.value; return (
            <li><button type="button" disabled={reason !== null}
              on:click={() => { if (reason === null) runAction(command.run); }}>
              <span>{command.label}</span><small>{reason ?? command.group}</small>
            </button></li>); }}
          </For>
        </ul>}
      </Show>
      <Show when={computed(() => matches.value.length > 0)}>{() =>
        <ul class="cms-destinations">
          <For each={matches} by={(item) => JSON.stringify(item)}>{(entry) => { const item = entry.value; return (
            <li><button type="button" title={item.href} on:click={() => choose(item.href)}>
              <span>{item.label}</span><small>{item.kind}</small>
            </button></li>); }}
          </For>
        </ul>}
      </Show>
    </Dialog>
  );
}
