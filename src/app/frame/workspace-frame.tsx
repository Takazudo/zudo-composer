import { computed, getScope, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import { composing } from "../../components/composing";
import { read, type MaybeSignal } from "../../components/reactive";
import { IconButton } from "./controls";
import type { FrameState } from "./frame-state";
import "./frame.css";

export interface WorkspaceFrameProps {
  frame: FrameState;
  /** The project the rail belongs to. */
  project: MaybeSignal<string>;
  rail: Child;
  children: Child;
}

/**
 * One destination inside the frame: the project rail, then the main region.
 * On a narrow window the rail opens over the page, takes focus, and gives it
 * back when it closes; what it covers cannot be reached meanwhile.
 */
export function WorkspaceFrame({ frame, project, rail, children }: WorkspaceFrameProps): Child {
  const scope = getScope();
  const railRef: Ref<HTMLElement> = { current: null };
  let opener: HTMLElement | null = null;
  scope.effect(() => {
    const open = frame.drawer.value;
    if (open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      requestAnimationFrame(() => railRef.current?.querySelector<HTMLElement>("button")?.focus());
      return;
    }
    const back = opener;
    opener = null;
    if (!back || !railRef.current?.contains(document.activeElement)) return;
    requestAnimationFrame(() => { if (back.isConnected) back.focus(); });
  });
  scope.onActivate(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || composing(event) || !frame.drawer.value) return;
      event.preventDefault();
      frame.closeRail();
    };
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  });
  return <>
    <aside ref={railRef} class="cms-rail cms-ui" aria-label={frame.labels.workspaceNavigation}>
      <div class="cms-project">
        <span class="cms-pmark" aria-hidden="true">{computed(() => ([...read(project).trim()][0] ?? "Z").toLocaleUpperCase())}</span>
        <b title={project}>{project}</b>
        <IconButton icon="panel-left-close" label={frame.labels.collapseSidebar} onClick={() => frame.closeRail()} />
      </div>
      {rail}
    </aside>
    <div class="cms-veil" on:click={() => { frame.closeRail(); }} />
    <main class="cms-main cms-ui" inert={frame.drawer}>{children}</main>
  </>;
}
