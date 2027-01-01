import { computed, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../components/icons/line-icon";
import { liveSlot, type LiveChild } from "../../components/rebuild";
import { read, type MaybeSignal } from "../../components/reactive";
import { IconButton } from "./controls";
import type { FrameState } from "./frame-state";

export interface TitleBarProps {
  frame: FrameState;
  title: MaybeSignal<string>;
  icon?: MaybeSignal<LineIconName>;
  /** The route or the count beside the title. */
  detail?: MaybeSignal<string>;
  /** The destination's main action, at the end of the row. */
  children?: LiveChild;
}

/** The row that names what is open; it holds the page's only `h1`. */
export function TitleBar({ frame, title, icon, detail = "", children }: TitleBarProps): Child {
  return (
    <header class="cms-titlebar">
      <IconButton icon="panel-left-open" label={frame.labels.openNavigation} class="cms-reopen" onClick={() => frame.openRail()} />
      <div class="cms-doc-title">
        {icon === undefined ? null : <LineIcon name={icon} size={21} />}
        <h1>{title}</h1>
        <span class="cms-path" hidden={computed(() => read(detail) === "")}>{detail}</span>
      </div>
      <span class="cms-spacer" />
      {liveSlot(children)}
    </header>
  );
}
