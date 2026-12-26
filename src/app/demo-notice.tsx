import { Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { HOSTED_DEMO_ELSEWHERE, HOSTED_DEMO_NOTICE_TITLE } from "../features/delivery/hosted-demo-notice-copy";
import { IconButton } from "./frame/controls";

const DISMISSED = "zudo-composer:demo-notice-dismissed";

function readDismissed(): boolean {
  try { return window.localStorage.getItem(DISMISSED) === "1"; } catch { return false; }
}

/** Says that this is a demo, on a phone only what becomes of the edits. Closing it is remembered; the same words stay in the guide. */
export function DemoNotice({ kept, covered }: { kept: string; covered: ReadonlySignal<boolean> }): Child {
  const open = signal(!readDismissed());
  const dismiss = () => {
    open.value = false;
    try { window.localStorage.setItem(DISMISSED, "1"); } catch { /* It stays closed until the page is left. */ }
  };
  return (
    <Show when={open}>{() => (
      <aside class="cms-app__notice cms-ui" aria-label={HOSTED_DEMO_NOTICE_TITLE} inert={covered}><p><b>{HOSTED_DEMO_NOTICE_TITLE}.</b> {kept}<span class="cms-app__notice-rest"> {HOSTED_DEMO_ELSEWHERE}</span></p><IconButton icon="x" size={15} label="Dismiss" onClick={dismiss} /></aside>
    )}</Show>
  );
}
