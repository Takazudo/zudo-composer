/** Where the editor stands over the full-window preview, in window pixels. */
export interface FloatBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** A sheet along the lower edge, on a window too narrow for anything else. */
  readonly narrow: boolean;
  /** Its height was chosen by hand and is kept. */
  readonly adjusted: boolean;
}

export type FloatGrip = "move" | "corner" | "left" | "top";
export interface WindowSize { readonly width: number; readonly height: number }

const NARROW = 700;
const MIN_WIDTH = 340;
const MIN_HEIGHT = 280;
/** The bar above the page stays clear. */
const TOP = 58;

export const windowSize = (): WindowSize => ({ width: window.innerWidth, height: window.innerHeight });

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Fits a box into the window, or places a first one at its right. */
export function placeFloat({ width, height }: WindowSize, wanted: Partial<FloatBox> | null = null): FloatBox {
  const narrow = width <= NARROW;
  const base = wanted?.narrow !== undefined && wanted.narrow !== narrow ? null : wanted;
  const h = clamp(
    (base?.adjusted && base.h) || (narrow ? height * .54 : Math.min(height - 130, 686)),
    Math.min(MIN_HEIGHT, height - 80),
    narrow ? Math.min(height - 72, height * .7) : height - 72,
  );
  const w = narrow ? width : clamp(base?.w ?? Math.min(430, width * .36), MIN_WIDTH, width - 24);
  return {
    x: narrow ? 0 : clamp(base?.x ?? width - w - 24, 3, width - w - 3),
    y: narrow ? height - h : clamp(base?.y ?? 86, TOP, height - h - 4),
    w, h, narrow, adjusted: base?.adjusted ?? false,
  };
}

/** The side of the window the element being edited leaves free. */
export function placeBeside(size: WindowSize, box: FloatBox | null, centre: number): FloatBox {
  const { w, narrow } = placeFloat(size, box);
  return placeFloat(size, narrow ? box : { ...box, x: centre > size.width / 2 ? 22 : size.width - w - 22 });
}

/** Moves or resizes a box by a distance measured from where the drag began. */
export function dragFloat(size: WindowSize, from: FloatBox, grip: FloatGrip, dx: number, dy: number): FloatBox {
  const box = { ...from, adjusted: true };
  if (grip === "move" && !from.narrow) return placeFloat(size, { ...box, x: from.x + dx, y: from.y + dy });
  if (grip === "corner") return placeFloat(size, { ...box, w: Math.min(size.width - from.x - 6, from.w + dx), h: Math.min(size.height - from.y - 6, from.h + dy) });
  if (grip === "left") {
    const x = clamp(from.x + dx, 6, from.x + from.w - MIN_WIDTH);
    return placeFloat(size, { ...box, x, w: from.w + from.x - x });
  }
  const y = clamp(from.y + dy, TOP + 2, from.y + from.h - MIN_HEIGHT);
  return placeFloat(size, { ...box, y, h: from.h + from.y - y });
}
