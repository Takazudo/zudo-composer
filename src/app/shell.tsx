import { computed, getScope, Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { composing } from "../components/composing";
import { layerOpen } from "../components/overlay";
import { read, type MaybeSignal } from "../components/reactive";
import { HOSTED_DEMO_ELSEWHERE, HOSTED_DEMO_KEPT, HOSTED_DEMO_KEPT_IN_TAB } from "../features/delivery/hosted-demo-notice-copy";
import type { ThemeController, ThemeSnapshot } from "../theme/theme";
import { registerCommands } from "./command-registry";
import { navigationFor, type Navigation } from "./destinations";
import { DemoNotice } from "./demo-notice";
import { followAccountLink } from "./frame/account-menu";
import type { FrameState } from "./frame/frame-state";
import { TopBar } from "./frame/top-bar";
import { HelpDialog } from "./help-dialog";
import type { HostAccount } from "./provider-integration";
import { SearchDialog } from "./search/search-dialog";
import { ConfirmStep } from "./studio/list-dialogs";
import type { SiteData } from "./studio/site-data";
import "./frame/frame.css";

export interface ShellProps {
  children: Child;
  navigation?: Navigation;
  path: MaybeSignal<string>;
  themeController: ThemeController;
  themeSnapshot: MaybeSignal<ThemeSnapshot>;
  frame: FrameState;
  /** The open project, once its workspace has opened; search reads it. */
  site: MaybeSignal<SiteData | null>;
  navigate: (href: string) => void;
  hostedDemo?: boolean;
  /** Starts a demo over; answers why when it cannot. Without it this browser keeps nothing of the demo. */
  resetDemo?: () => Promise<string | null>;
  account?: HostAccount;
}

/** True while the author types or a layer is open, so a single key means what they are typing. */
function occupied(event: KeyboardEvent): boolean {
  const target = event.composedPath()[0] ?? event.target;
  return target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));
}

/** The bar every destination shares, the destination under it, search and the guide. */
export function Shell({ children, navigation = navigationFor(), path, themeController, themeSnapshot, frame, site, navigate, hostedDemo = false, resetDemo, account }: ShellProps): Child {
  const layer = signal<"search" | "help" | "reset-demo" | null>(null);
  const project = computed(() => read(site));
  const close = () => { layer.value = null; };
  const search = () => { if (project.value) layer.value = "search"; };
  const askReset = resetDemo && (() => { layer.value = "reset-demo"; });
  const kept = resetDemo ? HOSTED_DEMO_KEPT : HOSTED_DEMO_KEPT_IN_TAB;
  getScope().onActivate(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || composing(event)) return;
      if (layerOpen()) return;
      const chord = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k";
      const slash = event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !occupied(event);
      if (!chord && !slash) return;
      event.preventDefault();
      search();
    };
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  });
  getScope().onActivate(() => registerCommands([
    { id: "help.open", group: "Help", label: "Open the guide", keywords: ["shortcuts", "keyboard"], run: () => { layer.value = "help"; } },
    { id: "appearance.toggle", group: "Appearance", label: "Switch between light and dark", keywords: ["theme", "colors"],
      run: () => themeController.setPreference(read(themeSnapshot).resolved === "dark" ? "light" : "dark") },
    ...(askReset ? [{ id: "demo.reset", group: "Help", label: "Reset this demo", keywords: ["start over"], run: askReset }] : []),
    ...(account?.links ?? []).map((link) => ({ id: `account.${link.href}`, group: "Account", label: link.label, run: () => followAccountLink(link) })),
  ]));
  return (
    <div class={computed(() => ["cms-app", frame.collapsed.value && "cms-app--collapsed", frame.drawer.value && "cms-app--drawer", frame.full.value && "cms-app--full"].filter(Boolean).join(" "))}>
      <TopBar navigation={navigation} path={path} themeController={themeController} themeSnapshot={themeSnapshot} account={account?.links ?? []} onSearch={search} onHelp={() => { layer.value = "help"; }} />
      {hostedDemo ? <DemoNotice kept={kept} covered={frame.drawer} /> : null}
      <div class="cms-space" id="workspace-destination" tabindex={-1}>{children}</div>
      <Show when={computed(() => layer.value === "search" && project.value !== null)}>{() => <SearchDialog destinations={navigation.all} site={project.value!} page={frame.page.value} navigate={navigate} onClose={close} />}</Show>
      <Show when={computed(() => layer.value === "help")}>{() => <HelpDialog themeController={themeController} themeSnapshot={themeSnapshot} demoCopy={hostedDemo ? `${kept} ${HOSTED_DEMO_ELSEWHERE}` : null} {...(askReset ? { onResetDemo: askReset } : {})} onClose={close} />}</Show>
      {resetDemo ? <Show when={computed(() => layer.value === "reset-demo")}>{() => <ConfirmStep title="Reset this demo?" message="Your drafts, new entries and uploads are removed from this browser." action="Reset demo" keep="Cancel" onConfirm={resetDemo} onClose={close} />}</Show> : null}
      <div class="cms-toast" role="status" aria-live="polite">{frame.toast}</div>
    </div>
  );
}
