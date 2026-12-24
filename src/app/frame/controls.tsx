import type { Child, Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon, type LineIconName } from "../../components/icons/line-icon";
import type { MaybeSignal } from "../../components/reactive";

export interface IconButtonProps {
  icon: MaybeSignal<LineIconName>;
  /** Names the control and shows as its tooltip. */
  label: MaybeSignal<string>;
  size?: number;
  class?: string;
  disabled?: MaybeSignal<boolean>;
  pressed?: MaybeSignal<boolean>;
  expanded?: MaybeSignal<boolean>;
  elementRef?: Ref<HTMLButtonElement>;
  onClick?: (event: MouseEvent) => void;
}

/** A square icon-only button of the frame. */
export function IconButton({ icon, label, size = 17, class: className, disabled, pressed, expanded, elementRef, onClick }: IconButtonProps): Child {
  return (
    <button
      type="button"
      class={className ? `cms-icon-btn ${className}` : "cms-icon-btn"}
      aria-label={label}
      title={label}
      disabled={disabled}
      aria-pressed={pressed}
      aria-expanded={expanded}
      {...(elementRef ? { ref: elementRef } : {})}
      {...(onClick ? { "on:click": onClick } : {})}
    >
      <LineIcon name={icon} size={size} />
    </button>
  );
}
