// Moving the map by hand: a drag, the wheel, two fingers or the keyboard. A
// drag may start anywhere, on a page too; only a press that stays put opens it.
// The handling follows zudo-website-planner (map/map-stage.tsx) at Takazudo/zudo-website-planner@438e9e3a.

import type { ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { composing } from "../../../components/composing";
import type { Camera, Pinch, Point } from "./map-camera";

export interface MapMoves {
  readonly camera: ReadonlySignal<Camera>;
  pan(dx: number, dy: number, from?: Camera): void;
  zoom(factor: number, at?: Point): void;
  pinch(before: Pinch, after: Pinch): void;
  fit(): void;
}

export interface MapGestureOptions {
  /** Everything over the map, its buttons included: the wheel must never scroll or zoom the editor from there. */
  readonly stage: HTMLElement;
  /** What is dragged, and what takes the keys. */
  readonly surface: HTMLElement;
  readonly map: MapMoves;
  readonly onDragging: (dragging: boolean) => void;
}

/** A press that moves less than this is a click; fingers are less steady than a mouse. */
const SLACK = { mouse: 4, pen: 6, touch: 8 } as const;
const KEY_STEP = 50;
export const ZOOM_STEP = { in: 1.16, out: .86 } as const;
const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [KEY_STEP, 0], ArrowRight: [-KEY_STEP, 0], ArrowUp: [0, KEY_STEP], ArrowDown: [0, -KEY_STEP] };

/** Safari reports a trackpad pinch with events of its own. */
type SafariGesture = Event & { readonly scale: number; readonly clientX: number; readonly clientY: number };

export function bindMapGestures({ stage, surface, map, onDragging }: MapGestureOptions): () => void {
  const fingers = new Map<number, Point>();
  let drag: { readonly id: number; readonly from: Point; readonly camera: Camera; moved: boolean } | null = null;
  let pinched: Pinch | null = null;
  let moved = false;
  let swallowClick = false;
  let safariScale: number | null = null;

  const local = (event: { readonly clientX: number; readonly clientY: number }): Point => {
    const { left, top } = surface.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const pinchNow = (): Pinch => {
    const [first, second] = [...fingers.values()] as [Point, Point];
    return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2, distance: Math.hypot(first.x - second.x, first.y - second.y) };
  };
  const capture = (id: number) => {
    try { surface.setPointerCapture(id); } catch { /* The pointer is gone already; its own end event follows. */ }
  };
  const begin = (id: number, already: boolean) => { drag = { id, from: fingers.get(id)!, camera: map.camera.value, moved: already }; };
  const reset = () => { fingers.clear(); drag = null; pinched = null; moved = false; };

  const onDown = (event: PointerEvent) => {
    // A first pointer means no other one is down, whatever the last gesture failed to report.
    if (event.isPrimary) reset();
    if (fingers.size === 0) swallowClick = false;
    if (fingers.size >= 2 || (event.pointerType === "mouse" && event.button > 1)) return;
    fingers.set(event.pointerId, local(event));
    if (fingers.size === 1) { begin(event.pointerId, false); return; }
    drag = null;
    moved = true;
    for (const id of fingers.keys()) capture(id);
    pinched = pinchNow();
    onDragging(true);
  };
  const onMove = (event: PointerEvent) => {
    if (!fingers.has(event.pointerId)) return;
    const at = local(event);
    fingers.set(event.pointerId, at);
    if (pinched) {
      const next = pinchNow();
      map.pinch(pinched, next);
      pinched = next;
      return;
    }
    if (drag?.id !== event.pointerId) return;
    const dx = at.x - drag.from.x, dy = at.y - drag.from.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < (SLACK[event.pointerType as keyof typeof SLACK] ?? SLACK.mouse)) return;
      drag.moved = true;
      moved = true;
      capture(event.pointerId);
      onDragging(true);
    }
    map.pan(dx, dy, drag.camera);
  };
  const onEnd = (event: PointerEvent) => {
    if (!fingers.delete(event.pointerId)) return;
    pinched = null;
    // One finger of a pinch lifted: the other goes on moving the map from here.
    if (fingers.size === 1) { begin([...fingers.keys()][0]!, true); return; }
    if (moved) swallowClick = true;
    reset();
    onDragging(false);
  };
  const onLost = (event: PointerEvent) => { if (event.target === surface) onEnd(event); };
  const onClick = (event: MouseEvent) => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  };
  // The middle button moves the map instead of starting the browser's own scrolling.
  const onMouseDown = (event: MouseEvent) => { if (event.button === 1) event.preventDefault(); };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? 400 : 1;
    if (event.ctrlKey || event.metaKey) {
      if (safariScale !== null) return;
      const steps = Math.max(-200, Math.min(200, event.deltaY * unit));
      // A trackpad pinch arrives as small steps, a mouse wheel as large ones.
      map.zoom(Math.exp(-steps * (Math.abs(steps) < 40 ? .008 : .0018)), local(event));
      return;
    }
    const sideways = event.shiftKey && event.deltaX === 0;
    map.pan(-(sideways ? event.deltaY : event.deltaX) * unit, sideways ? 0 : -event.deltaY * unit);
  };
  const onGesture = (event: Event) => {
    event.preventDefault();
    const { scale, clientX, clientY } = event as SafariGesture;
    if (event.type === "gestureend") { safariScale = null; return; }
    if (safariScale !== null && safariScale > 0 && scale > 0 && fingers.size === 0) map.zoom(scale / safariScale, local({ clientX, clientY }));
    safariScale = scale;
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || composing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const arrow = event.target === surface ? ARROWS[event.key] : undefined;
    if (arrow) map.pan(...arrow);
    else if (event.key === "+" || event.key === "=") map.zoom(ZOOM_STEP.in);
    else if (event.key === "-") map.zoom(ZOOM_STEP.out);
    else if (event.key === "0") map.fit();
    else return;
    event.preventDefault();
  };

  const gestures = ["gesturestart", "gesturechange", "gestureend"];
  surface.addEventListener("pointerdown", onDown);
  surface.addEventListener("pointermove", onMove);
  surface.addEventListener("pointerup", onEnd);
  surface.addEventListener("pointercancel", onEnd);
  surface.addEventListener("lostpointercapture", onLost);
  surface.addEventListener("click", onClick, true);
  surface.addEventListener("mousedown", onMouseDown);
  stage.addEventListener("wheel", onWheel, { passive: false });
  stage.addEventListener("keydown", onKey);
  for (const type of gestures) stage.addEventListener(type, onGesture);
  return () => {
    surface.removeEventListener("pointerdown", onDown);
    surface.removeEventListener("pointermove", onMove);
    surface.removeEventListener("pointerup", onEnd);
    surface.removeEventListener("pointercancel", onEnd);
    surface.removeEventListener("lostpointercapture", onLost);
    surface.removeEventListener("click", onClick, true);
    surface.removeEventListener("mousedown", onMouseDown);
    stage.removeEventListener("wheel", onWheel);
    stage.removeEventListener("keydown", onKey);
    for (const type of gestures) stage.removeEventListener(type, onGesture);
  };
}
