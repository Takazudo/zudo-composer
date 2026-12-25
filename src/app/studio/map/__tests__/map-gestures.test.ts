import { signal } from "@takazudo/zfb/zudo-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Camera } from "../map-camera";
import { bindMapGestures, ZOOM_STEP } from "../map-gestures";

const camera = signal<Camera>({ x: 0, y: 0, zoom: 1 });
const map = { camera, pan: vi.fn(), zoom: vi.fn(), pinch: vi.fn(), fit: vi.fn() };
const onDragging = vi.fn();
const opened = vi.fn();
let stage: HTMLElement, surface: HTMLElement, page: HTMLElement, release: () => void;

beforeEach(() => {
  document.body.innerHTML = `<div id="stage"><div id="surface" tabindex="0"><button id="page">About</button></div><button id="zoom">+</button></div>`;
  stage = document.getElementById("stage")!;
  surface = document.getElementById("surface")!;
  page = document.getElementById("page")!;
  surface.setPointerCapture = vi.fn();
  page.addEventListener("click", opened);
  release = bindMapGestures({ stage, surface, map, onDragging });
});
afterEach(() => { release(); vi.clearAllMocks(); document.body.innerHTML = ""; });

const point = (type: string, x: number, y: number, init: PointerEventInit = {}, target: Element = page) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: "mouse", clientX: x, clientY: y, ...init }));
const press = () => { page.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); };
const wheel = (init: WheelEventInit, target: Element = surface) => { const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init }); target.dispatchEvent(event); return event; };

describe("moving the map by hand", () => {
  it("drags from anywhere, a page too, and does not open the page the drag began on", () => {
    point("pointerdown", 100, 100);
    point("pointermove", 160, 130);
    expect(map.pan).toHaveBeenLastCalledWith(60, 30, { x: 0, y: 0, zoom: 1 });
    expect(onDragging).toHaveBeenLastCalledWith(true);
    point("pointerup", 160, 130);
    press();
    expect(onDragging).toHaveBeenLastCalledWith(false);
    expect(opened).not.toHaveBeenCalled();
    press();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it.each([["mouse", 3], ["touch", 7]])("takes a %s press that moves %i px for a click", (pointerType, slip) => {
    point("pointerdown", 100, 100, { pointerType });
    point("pointermove", 100 + slip, 100, { pointerType });
    point("pointerup", 100 + slip, 100, { pointerType });
    press();
    expect(map.pan).not.toHaveBeenCalled();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("zooms with two fingers and goes on moving when one of them is lifted", () => {
    const touch = { pointerType: "touch" }, second = { ...touch, pointerId: 2, isPrimary: false };
    point("pointerdown", 100, 100, touch);
    point("pointerdown", 200, 100, second);
    point("pointermove", 260, 100, second);
    expect(map.pinch).toHaveBeenLastCalledWith({ x: 150, y: 100, distance: 100 }, { x: 180, y: 100, distance: 160 });
    point("pointerup", 260, 100, second);
    point("pointermove", 110, 90, touch);
    expect(map.pan).toHaveBeenLastCalledWith(10, -10, { x: 0, y: 0, zoom: 1 });
    point("pointerup", 110, 90, touch);
    press();
    expect(opened).not.toHaveBeenCalled();
  });

  it("starts afresh after a gesture the browser took over", () => {
    const touch = { pointerType: "touch" };
    point("pointerdown", 100, 100, touch);
    point("pointercancel", 100, 100, touch);
    point("pointermove", 200, 200, touch);
    expect(map.pan).not.toHaveBeenCalled();
    point("pointerdown", 50, 50, { ...touch, pointerId: 7 });
    point("pointermove", 80, 50, { ...touch, pointerId: 7 });
    expect(map.pan).toHaveBeenLastCalledWith(30, 0, { x: 0, y: 0, zoom: 1 });
  });

  it("scrolls with the wheel and zooms with Ctrl or a trackpad pinch, never the editor behind it", () => {
    expect(wheel({ deltaX: 12, deltaY: 40 }).defaultPrevented).toBe(true);
    expect(map.pan).toHaveBeenLastCalledWith(-12, -40);
    wheel({ deltaY: 40, shiftKey: true });
    expect(map.pan).toHaveBeenLastCalledWith(-40, 0);
    expect(wheel({ deltaY: -10, ctrlKey: true, clientX: 30, clientY: 20 }).defaultPrevented).toBe(true);
    expect(map.zoom).toHaveBeenLastCalledWith(Math.exp(.08), { x: 30, y: 20 });
    wheel({ deltaY: -120, ctrlKey: true });
    expect(map.zoom.mock.lastCall![0]).toBeCloseTo(Math.exp(.216));
    expect(wheel({ deltaY: 10 }, document.getElementById("zoom")!).defaultPrevented).toBe(true);
  });

  it("moves with the arrow keys, zooms with plus and minus and fits with 0", () => {
    const key = (value: string, target: Element = surface, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...init }));
    key("ArrowLeft");
    expect(map.pan).toHaveBeenLastCalledWith(50, 0);
    // On a page the arrow keys go from page to page.
    key("ArrowDown", page);
    expect(map.pan).toHaveBeenCalledTimes(1);
    key("+", page);
    key("-");
    expect(map.zoom.mock.calls).toEqual([[ZOOM_STEP.in], [ZOOM_STEP.out]]);
    key("0", surface, { metaKey: true });
    expect(map.fit).not.toHaveBeenCalled();
    key("0");
    expect(map.fit).toHaveBeenCalledTimes(1);
  });
});
