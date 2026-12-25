import { describe, expect, it } from "vitest";
import { formatMoment } from "../format-moment";

describe("formatMoment", () => {
  it("names the day and the time in the reader's language", () => {
    const date = new Date(2026, 7, 26, 9, 41);
    expect(formatMoment(date.toISOString())).toBe(new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date));
  });

  it("says nothing for a value that is no moment", () => {
    expect(formatMoment("not a date")).toBe("");
    expect(formatMoment("")).toBe("");
  });
});
