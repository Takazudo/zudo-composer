import { describe, expect, it } from "vitest";
import { dragFloat, placeBeside, placeFloat } from "../float-box";

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

describe("floating editor box", () => {
  it("first stands at the right of a wide window and along the lower edge of a narrow one", () => {
    expect(placeFloat(DESK)).toEqual({ x: 986, y: 86, w: 430, h: 686, narrow: false, adjusted: false });
    const sheet = placeFloat(PHONE);
    expect(sheet).toMatchObject({ x: 0, w: 390, narrow: true });
    expect(sheet.y + sheet.h).toBe(844);
    expect(sheet.h).toBeCloseTo(844 * .54);
  });

  it("starts over when the window turns narrow or wide, and otherwise keeps the chosen place", () => {
    const moved = dragFloat(DESK, placeFloat(DESK), "move", -300, 40);
    expect(placeFloat({ width: 1300, height: 900 }, moved)).toMatchObject({ x: 686, y: 126, w: 430 });
    expect(placeFloat(PHONE, moved)).toEqual(placeFloat(PHONE));
    expect(placeFloat(DESK, placeFloat(PHONE))).toEqual(placeFloat(DESK));
  });

  it("leaves the clicked element free", () => {
    expect(placeBeside(DESK, null, 900).x).toBe(22);
    expect(placeBeside(DESK, null, 300).x).toBe(988);
    expect(placeBeside(PHONE, null, 300).x).toBe(0);
  });

  it("stays in the window while it is moved", () => {
    const box = placeFloat(DESK);
    expect(dragFloat(DESK, box, "move", 900, 900)).toMatchObject({ x: 1007, y: 210 });
    expect(dragFloat(DESK, box, "move", -2000, -900)).toMatchObject({ x: 3, y: 58 });
  });

  it("resizes from the corner, the left edge and the top edge within its limits", () => {
    const box = dragFloat(DESK, placeFloat(DESK), "move", -500, 0);
    expect(dragFloat(DESK, box, "corner", 60, -120)).toMatchObject({ x: 486, y: 86, w: 490, h: 566 });
    expect(dragFloat(DESK, box, "corner", -400, -900)).toMatchObject({ w: 340, h: 280 });
    expect(dragFloat(DESK, box, "left", 40, 0)).toMatchObject({ x: 526, w: 390 });
    expect(dragFloat(DESK, box, "left", 400, 0)).toMatchObject({ x: 576, w: 340 });
    expect(dragFloat(DESK, box, "top", 0, 100)).toMatchObject({ y: 186, h: 586 });
  });

  it("changes only the height of the sheet on a phone, and keeps that height", () => {
    const taller = dragFloat(PHONE, placeFloat(PHONE), "move", 50, -100);
    expect(taller).toMatchObject({ x: 0, w: 390, adjusted: true });
    expect(taller.h).toBeCloseTo(844 * .54 + 100);
    expect(placeFloat(PHONE, taller).h).toBeCloseTo(taller.h);
    expect(dragFloat(PHONE, taller, "move", 0, -900).h).toBeCloseTo(844 * .7);
  });
});
