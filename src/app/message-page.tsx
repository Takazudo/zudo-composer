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

/** Says one thing in the place of the editor: it is opening, or why it cannot. */
export function MessagePage({ title, busy = false, detail, actions, children }: MessagePageProps): Child {
  return (
    <main class={`cms-message cms-ui${busy ? " cms-message--busy" : ""}`} aria-busy={busy}>
      <LineIcon name={busy ? "loader-circle" : "circle-alert"} size={22} />
      <h1 role={busy ? "status" : undefined}>{title}</h1>
      {children}
      {detail}
      {actions ? <div class="cms-message__actions">{actions}</div> : null}
    </main>
  );
}
