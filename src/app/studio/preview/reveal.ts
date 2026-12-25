// Brings up what a page hides, the way a visitor would: by picking an option,
// unfolding a part, or pressing the button that opens a menu.

import type { Scope } from "@takazudo/zfb/zudo-react";
import { TARGET_ATTRIBUTE } from "./page-areas";

const CONTROL = "[aria-controls][aria-expanded]";
/** How long a page may take to draw what a button opens. */
const OPENING_FRAMES = 12;

/** What an element is seen as: an option of a closed list shows only as that list. */
export const seenAs = (element: Element): Element => element.closest("select") ?? element;
export const isShown = (element: Element): boolean => {
  const seen = seenAs(element);
  // An element that only groups others has no box of its own.
  return [seen, ...seen.children].some((part) => part.getClientRects().length > 0) && seen.ownerDocument.defaultView?.getComputedStyle(seen).visibility !== "hidden";
};

/** The one to look at, where a page draws the same thing more than once. */
export const shownFirst = (elements: readonly Element[]): Element | undefined => elements.find(isShown) ?? elements[0];

const isOpen = (control: Element): boolean => control.getAttribute("aria-expanded") === "true";
const partOf = (control: Element): Element | null => control.ownerDocument.getElementById(control.getAttribute("aria-controls") ?? "");
const holds = (control: Element, element: Element): boolean => partOf(control)?.contains(element) === true;

/** Whether pressing here is about opening or closing a part of the page: its button, or a button inside it. */
export function menuButton(target: Element): Element | null {
  const button = target.closest(`${CONTROL}, button, [role='button']`);
  if (!button || button.matches(CONTROL)) return button;
  return [...button.ownerDocument.querySelectorAll(CONTROL)].some((control) => isOpen(control) && holds(control, button)) ? button : null;
}

/** The visible button that opens what hides the element. */
function closedAround(element: Element, pressed: readonly Element[]): Element | undefined {
  const closed = [...element.ownerDocument.querySelectorAll(CONTROL)].filter((control) => !isOpen(control) && !pressed.includes(control) && isShown(control));
  const named = closed.find((control) => holds(control, element));
  if (named) return named;
  // Some pages draw a part only while it is open; its button then sits in the component that holds the element.
  for (let around = element.parentElement?.closest(`[${TARGET_ATTRIBUTE}]`); around; around = around.parentElement?.closest(`[${TARGET_ATTRIBUTE}]`)) {
    const component = around;
    const beside = closed.find((control) => partOf(control) === null && component.contains(control));
    if (beside) return beside;
  }
  return undefined;
}

export interface Revealer {
  /** Whether the click under way is the editor's own. */
  readonly pressing: () => boolean;
  /**
   * Brings up one of what `find` names and hands it over, at once where the page can.
   * `find` is asked again after each step, since a page may draw them anew.
   */
  readonly bring: (find: () => readonly Element[], then: (element: Element) => void) => void;
}

export function createRevealer(scope: Scope): Revealer {
  let pressing = false;
  let opened: readonly Element[] = [];
  let stop = () => {};
  scope.onCleanup(() => stop());

  /** Presses a button of the page and keeps the keyboard where it is: a menu often takes the focus when it opens. */
  const press = (control: Element) => {
    const held = document.activeElement;
    const view = control.ownerDocument.defaultView;
    const frame = view?.frameElement ?? null;
    const giveBack = () => {
      if (!frame || held === frame || document.activeElement !== frame) return;
      if (held instanceof HTMLElement && held !== document.body) held.focus({ preventScroll: true });
      else (frame as HTMLElement).blur();
    };
    pressing = true;
    try { (control as HTMLElement).click(); } finally { pressing = false; }
    giveBack();
    view?.requestAnimationFrame(giveBack);
  };
  /** Closes parts of the page from the inside out. */
  const close = (controls: readonly Element[]) => {
    for (const control of [...controls].reverse()) if (control.isConnected && control.ownerDocument.defaultView && isOpen(control)) press(control);
  };

  return {
    pressing: () => pressing,
    bring(find, then) {
      stop();
      const pressed: Element[] = [];
      let frames = 0;
      const pick = () => {
        const elements = find();
        return elements.find(isShown) ?? elements.find((element) => closedAround(element, pressed)) ?? elements[0];
      };
      const look = () => {
        let element = pick();
        if (!element) return;
        if (!pressed.length) {
          const kept = opened.filter((control) => holds(control, element!));
          close(opened.filter((control) => !kept.includes(control)));
          opened = kept;
        }
        const option = element.closest("option");
        if (option) option.selected = true;
        for (let around = element.parentElement?.closest("details"); around; around = around.parentElement?.closest("details")) around.open = true;
        for (let control: Element | undefined; !isShown(element) && (control = closedAround(element, pressed)); element = pick() ?? element) {
          pressed.push(control);
          press(control);
        }
        if (!isShown(element) && pressed.length && frames < OPENING_FRAMES) {
          frames += 1;
          const view = element.ownerDocument.defaultView!;
          const frame = view.requestAnimationFrame(look);
          stop = () => view.cancelAnimationFrame(frame);
          return;
        }
        const vain = pressed.filter((control) => partOf(control) !== null && !holds(control, element));
        close(vain);
        opened = [...new Set([...opened, ...pressed.filter((control) => !vain.includes(control))])];
        then(element);
      };
      look();
    },
  };
}
