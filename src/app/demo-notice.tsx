import { Show, signal, type Child } from "@takazudo/zfb/zudo-react";
import { HOSTED_DEMO_NOTICE_COPY, HOSTED_DEMO_NOTICE_TITLE } from "../features/delivery/hosted-demo-notice-copy";
import { IconButton } from "./frame/controls";

const DISMISSED = "zudo-composer:demo-notice-dismissed";

function readDismissed(): boolean {
  try { return window.localStorage.getItem(DISMISSED) === "1"; } catch { return false; }
}

/** One line that says this is a demo. Closing it is remembered; the same words stay in the guide. */
export function DemoNotice(): Child {
  const open = signal(!readDismissed());
  const dismiss = () => {
    open.value = false;
    try { window.localStorage.setItem(DISMISSED, "1"); } catch { /* It stays closed until the page is left. */ }
  };
  return (
    <Show when={open}>{() => (
      <div class="cms-app__notice cms-ui" role="note"><p><b>{HOSTED_DEMO_NOTICE_TITLE}.</b> {HOSTED_DEMO_NOTICE_COPY}</p><IconButton icon="x" size={15} label="Dismiss" onClick={dismiss} /></div>
    )}</Show>
  );
}
