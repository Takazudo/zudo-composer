import { computed, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { layerOpen } from "../components/overlay";
import { read, type MaybeSignal } from "../components/reactive";
import type { ThemeController, ThemeSnapshot } from "../theme/theme";
import { registerCommands } from "./command-registry";
import { DemoNotice } from "./demo-notice";
import type { FrameState } from "./frame/frame-state";
import { TopBar } from "./frame/top-bar";
import { HelpDialog } from "./help-dialog";
import { SearchDialog } from "./search/search-dialog";
import type { SiteData } from "./studio/site-data";
import "./frame/frame.css";

export interface ShellProps {
  children: Child;
  path: MaybeSignal<string>;
  themeController: ThemeController;
  themeSnapshot: MaybeSignal<ThemeSnapshot>;
  frame: FrameState;
  /** The open project, once its workspace has opened; search reads it. */
  site: MaybeSignal<SiteData | null>;
  navigate: (href: string) => void;
  /** True while a navigation waits for saves. */
  busy?: MaybeSignal<boolean>;
  error?: MaybeSignal<string | null>;
  hostedDemo?: boolean;
}

/** True while the author types or a layer is open, so a single key means what they are typing. */
function occupied(event: KeyboardEvent): boolean {
  const target = event.target;
  return target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));
}

/** The bar every destination shares, the destination under it, search and the guide. */
export function Shell({ children, path, themeController, themeSnapshot, frame, site, navigate, busy = false, error = null, hostedDemo = false }: ShellProps): Child {
  const layer = signal<"search" | "help" | null>(null);
  const project = computed(() => read(site));
  const close = () => { layer.value = null; };
  getScope().onActivate(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (layerOpen()) return;
      const chord = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k";
      const slash = event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !occupied(event);
      if (!chord && !slash) return;
      event.preventDefault();
      layer.value = "search";
    };
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  });
  getScope().onActivate(() => registerCommands([
    { id: "help.open", group: "Help", label: "Open the guide", keywords: ["shortcuts", "keyboard"], run: () => { layer.value = "help"; } },
    { id: "appearance.toggle", group: "Appearance", label: "Switch between light and dark", keywords: ["theme", "colors"],
      run: () => themeController.setPreference(read(themeSnapshot).resolved === "dark" ? "light" : "dark") },
  ]));
  return (
    <div class={computed(() => ["cms-app", frame.collapsed.value && "cms-app--collapsed", frame.drawer.value && "cms-app--drawer", frame.full.value && "cms-app--full"].filter(Boolean).join(" "))}>
      <TopBar path={path} themeController={themeController} themeSnapshot={themeSnapshot} onSearch={() => { layer.value = "search"; }} onHelp={() => { layer.value = "help"; }} />
      {hostedDemo ? <DemoNotice /> : null}
      <Show when={computed(() => read(busy))}>{() => <p role="status" class="cms-app__alert">Waiting for workspace saves…</p>}</Show>
      <Show when={computed(() => Boolean(read(error)))}>{() => <p role="alert" class="cms-app__alert">{computed(() => read(error))}</p>}</Show>
      <div class="cms-space" id="workspace-destination" tabindex={-1}>{children}</div>
      <Show when={computed(() => layer.value === "search" && project.value !== null)}>{() => <SearchDialog site={project.value!} page={frame.page.value} navigate={navigate} onClose={close} />}</Show>
      <Show when={computed(() => layer.value === "help")}>{() => <HelpDialog themeController={themeController} themeSnapshot={themeSnapshot} hostedDemo={hostedDemo} onClose={close} />}</Show>
      <div class="cms-toast" role="status" aria-live="polite">{frame.toast}</div>
    </div>
  );
}
