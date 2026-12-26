import { Show, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { HOSTED_DEMO_NOTICE_COPY, HOSTED_DEMO_NOTICE_TITLE } from "../features/delivery/hosted-demo-notice-copy";
import { IconButton } from "./frame/controls";

const DISMISSED = "zudo-composer:demo-notice-dismissed";

function readDismissed(): boolean {
  try { return window.localStorage.getItem(DISMISSED) === "1"; } catch { return false; }
}

/** One line that says this is a demo. Closing it is remembered; the same words stay in the guide. */
export function DemoNotice({ covered }: { covered: ReadonlySignal<boolean> }): Child {
  const open = signal(!readDismissed());
  const dismiss = () => {
    open.value = false;
    try { window.localStorage.setItem(DISMISSED, "1"); } catch { /* It stays closed until the page is left. */ }
  };
  return (
    <Show when={open}>{() => (
      <aside class="cms-app__notice cms-ui" aria-label={HOSTED_DEMO_NOTICE_TITLE} inert={covered}><p><b>{HOSTED_DEMO_NOTICE_TITLE}.</b> {HOSTED_DEMO_NOTICE_COPY}</p><IconButton icon="x" size={15} label="Dismiss" onClick={dismiss} /></aside>
    )}</Show>
  );
}
