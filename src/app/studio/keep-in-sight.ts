import type { Ref, Scope } from "@takazudo/zfb/zudo-react";
import { distinct } from "../../components/reactive";

/** Keeps the open row of a list in sight. `watch` names what is open and which rows there are; the list stays where it is while that is the same. */
export function keepInSight(scope: Scope, list: Ref<HTMLElement>, watch: () => string): void {
  const watched = distinct(scope, watch);
  scope.effect(() => {
    void watched.value;
    requestAnimationFrame(() => {
      const box = list.current;
      const row = box?.querySelector("[aria-current]");
      if (!box?.clientHeight || !row) return;
      const at = row.getBoundingClientRect();
      const within = box.getBoundingClientRect();
      if (at.top < within.top || at.bottom > within.bottom) box.scrollTop += at.top - within.top - (within.height - at.height) / 2;
    });
  });
}
