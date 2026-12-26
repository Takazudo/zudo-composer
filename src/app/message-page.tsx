import type { Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../components/icons/line-icon";
import "./message-page.css";

export interface MessagePageProps {
  title: string;
  /** Something is still going on; the message appears only when that takes a while. */
  busy?: boolean;
  /** What a developer needs to find the cause. */
  detail?: Child;
  actions?: Child;
  children?: Child;
}

/** How long the page may take before it says that something is still going on. */
const PATIENCE_MS = 400;

/** Says one thing in the place of the editor: it is opening, or why it cannot. */
export function MessagePage({ title, busy = false, detail, actions, children }: MessagePageProps): Child {
  // Counted from the start of the page, so a message that takes the place of the same one does not fade in again.
  const wait = busy ? { "animation-delay": `${Math.round(PATIENCE_MS - performance.now())}ms` } : undefined;
  return (
    <main class={`cms-message cms-ui${busy ? " cms-message--busy" : ""}`} aria-busy={busy} style={wait}>
      <LineIcon name={busy ? "loader-circle" : "circle-alert"} size={22} />
      <h1 role={busy ? "status" : undefined}>{title}</h1>
      {children}
      {detail}
      {actions ? <div class="cms-message__actions">{actions}</div> : null}
    </main>
  );
}
