// How the map is looked at: where its corner is in the view and how large it
// is drawn. Everything here is arithmetic, so it can be checked without a page.
// The steps follow zudo-website-planner (map/layout.ts) at Takazudo/zudo-website-planner@438e9e3a.

import type { Box, MapLayout, Size } from "./map-layout";

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Two fingers: the point between them in the view, and how far apart they are. */
export interface Pinch extends Point {
  readonly distance: number;
}

const MIN_ZOOM = .4;
const MAX_ZOOM = 2;
const FIT_ZOOM = { min: .56, max: 1.32 } as const;
/** Room the zoom buttons take at the bottom of the view. */
const CONTROLS = 46;
/** The least distance between a page and the border of a fitted view. */
const MARGIN = 8;
/** How much of the map always stays in the view, so that it cannot be lost. */
const REACH = 72;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The whole map in the view, or, where that would be too small to read, its start with `home` as near the middle as the pages allow. */
export function fitCamera({ width, height, pages }: Pick<MapLayout, "width" | "height" | "pages">, view: Size, home: Box | undefined): Camera {
  const room = view.height - CONTROLS;
  const zoom = clamp(Math.min((view.width - 20) / width, (room - 10) / height), FIT_ZOOM.min, FIT_ZOOM.max);
  const spare = room - height * zoom;
  const first = MARGIN - pages.y * zoom, last = room - MARGIN - (pages.y + pages.height) * zoom;
  const centred = home ? room / 2 - (home.y + home.height / 2) * zoom : first;
  return { zoom, x: Math.max(4, (view.width - width * zoom) / 2), y: spare >= 0 ? spare / 2 : clamp(centred, Math.min(first, last), Math.max(first, last)) };
}

/** Moves the map, keeping a part of it in the view. */
export function panCamera(camera: Camera, dx: number, dy: number, map: Size, view: Size): Camera {
  return {
    zoom: camera.zoom,
    x: clamp(camera.x + dx, Math.min(camera.x, REACH - map.width * camera.zoom), Math.max(camera.x, view.width - REACH)),
    y: clamp(camera.y + dy, Math.min(camera.y, REACH - map.height * camera.zoom), Math.max(camera.y, view.height - REACH)),
  };
}

/** Zooms and keeps the point under the pointer where it is. */
export function zoomCamera(camera: Camera, factor: number, at: Point): Camera {
  const zoom = clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const ratio = zoom / camera.zoom;
  return { zoom, x: at.x - (at.x - camera.x) * ratio, y: at.y - (at.y - camera.y) * ratio };
}

/** Two fingers zoom around the point between them and move the map along with it. */
export function pinchCamera(camera: Camera, before: Pinch, after: Pinch): Camera {
  const factor = after.distance / before.distance;
  const zoomed = Number.isFinite(factor) && factor > 0 ? zoomCamera(camera, factor, before) : camera;
  return { zoom: zoomed.zoom, x: zoomed.x + after.x - before.x, y: zoomed.y + after.y - before.y };
}

/** The camera that shows a page, or null when it is in the view already. */
export function revealCamera(camera: Camera, page: Box, view: Size): Camera | null {
  const left = page.x * camera.zoom + camera.x, top = page.y * camera.zoom + camera.y;
  const right = left + page.width * camera.zoom, bottom = top + page.height * camera.zoom;
  if (left >= 4 && top >= 4 && right <= view.width - 4 && bottom <= view.height - CONTROLS) return null;
  return centreCamera(camera, { x: page.x + page.width / 2, y: page.y + page.height / 2 }, view);
}

/** Puts one point of the map in the middle of the view. */
export function centreCamera(camera: Camera, point: Point, view: Size): Camera {
  return { zoom: camera.zoom, x: view.width / 2 - point.x * camera.zoom, y: (view.height - CONTROLS) / 2 - point.y * camera.zoom };
}

/** Keeps a page where it is on the screen after others around it moved. */
export function holdCamera(camera: Camera, before: Point, after: Point): Camera {
  return { zoom: camera.zoom, x: camera.x + (before.x - after.x) * camera.zoom, y: camera.y + (before.y - after.y) * camera.zoom };
}

/** Whether some page reaches out of the view. */
export function outOfView({ x, y, zoom }: Camera, pages: Box, view: Size): boolean {
  return x + pages.x * zoom < 0 || y + pages.y * zoom < 0 || x + (pages.x + pages.width) * zoom > view.width || y + (pages.y + pages.height) * zoom > view.height;
}

/** The part of the map that is in the view, in the map's own coordinates. */
export function shownPart(camera: Camera, view: Size): Box {
  return { x: -camera.x / camera.zoom, y: -camera.y / camera.zoom, width: view.width / camera.zoom, height: view.height / camera.zoom };
}
