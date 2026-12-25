import { describe, expect, it } from "vitest";
import { centreCamera, fitCamera, holdCamera, outOfView, panCamera, pinchCamera, revealCamera, shownPart, zoomCamera } from "../map-camera";

const map = { width: 960, height: 700, pages: { x: 30, y: 29, width: 900, height: 638 } };
const home = { x: 30, y: 316, width: 202, height: 64 };
const seen = (camera: { x: number; y: number; zoom: number }, point: { x: number; y: number }) => ({ x: camera.x + point.x * camera.zoom, y: camera.y + point.y * camera.zoom });

describe("map camera", () => {
  it("fits the whole map, above the zoom buttons and never larger than 132%", () => {
    const camera = fitCamera(map, { width: 1168, height: 705 }, home);
    expect(camera.zoom).toBeCloseTo((705 - 56) / 700);
    expect(camera.x).toBeCloseTo((1168 - 960 * camera.zoom) / 2);
    expect(outOfView(camera, map.pages, { width: 1168, height: 705 })).toBe(false);
    expect(fitCamera({ ...map, width: 200, height: 100 }, { width: 1168, height: 705 }, home).zoom).toBe(1.32);
  });

  it("starts with the first page in the view where the whole map would be too small to read", () => {
    const view = { width: 390, height: 640 };
    const long = { width: 960, height: 2600, pages: { x: 30, y: 29, width: 900, height: 2538 } };
    const first = { ...home, y: 1266 };
    const camera = fitCamera(long, view, first);
    expect(camera).toMatchObject({ zoom: .56, x: 4 });
    expect(seen(camera, { x: 30, y: first.y + 32 }).y).toBeCloseTo((view.height - 46) / 2);
    expect(outOfView(camera, long.pages, view)).toBe(true);
    // A first page near the top does not leave the top of the view empty.
    expect(seen(fitCamera(long, view, { ...home, y: 29 }), { x: 30, y: 29 }).y).toBeCloseTo(8);
  });

  it("moves with a drag and always leaves a part of the map to grab", () => {
    const view = { width: 1000, height: 600 }, camera = { x: 20, y: 10, zoom: 1 };
    expect(panCamera(camera, -120, 45, map, view)).toEqual({ x: -100, y: 55, zoom: 1 });
    expect(panCamera(camera, -9000, -9000, map, view)).toEqual({ x: 72 - 960, y: 72 - 700, zoom: 1 });
    expect(panCamera(camera, 9000, 9000, map, view)).toEqual({ x: 1000 - 72, y: 600 - 72, zoom: 1 });
    // Where zooming left the map further out, a drag never jumps.
    expect(panCamera({ x: 1200, y: 10, zoom: 1 }, 5, 0, map, view).x).toBe(1200);
  });

  it("keeps the point under the pointer while zooming, between 40% and 200%", () => {
    const camera = { x: 50, y: 20, zoom: 1 }, at = { x: 300, y: 200 };
    const closer = zoomCamera(camera, 1.16, at);
    const point = { x: (at.x - camera.x) / camera.zoom, y: (at.y - camera.y) / camera.zoom };
    expect(seen(closer, point).x).toBeCloseTo(at.x);
    expect(seen(closer, point).y).toBeCloseTo(at.y);
    expect(zoomCamera(camera, 100, at).zoom).toBe(2);
    expect(zoomCamera(camera, .001, at).zoom).toBe(.4);
  });

  it("follows two fingers that spread and move at once", () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const next = pinchCamera(camera, { x: 100, y: 100, distance: 100 }, { x: 130, y: 90, distance: 150 });
    expect(next.zoom).toBe(1.5);
    expect(seen(next, { x: 100, y: 100 })).toEqual({ x: 130, y: 90 });
    // Two fingers on one spot say nothing about zoom.
    expect(pinchCamera(camera, { x: 10, y: 10, distance: 0 }, { x: 12, y: 10, distance: 30 })).toEqual({ x: 2, y: 0, zoom: 1 });
  });

  it("brings a page into the view only when some of it is outside or under the zoom buttons", () => {
    const view = { width: 800, height: 600 };
    expect(revealCamera({ x: 0, y: 0, zoom: 1 }, home, view)).toBeNull();
    const under = revealCamera({ x: 0, y: 200, zoom: 1 }, home, view)!;
    expect(seen(under, { x: 131, y: 348 })).toEqual({ x: 400, y: (600 - 46) / 2 });
    expect(centreCamera({ x: 0, y: 0, zoom: 2 }, { x: 10, y: 10 }, view)).toEqual({ x: 380, y: 257, zoom: 2 });
  });

  it("keeps a page in place when others move around it, and knows what it shows", () => {
    const camera = { x: 10, y: 10, zoom: .5 };
    const next = holdCamera(camera, { x: 100, y: 400 }, { x: 100, y: 100 });
    expect(seen(next, { x: 100, y: 100 })).toEqual(seen(camera, { x: 100, y: 400 }));
    expect(shownPart(camera, { width: 200, height: 100 })).toEqual({ x: -20, y: -20, width: 400, height: 200 });
  });
});
