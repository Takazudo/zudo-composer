import { describe, expect, it } from "vitest";
import { brochureIndex } from "../../../../test/brochure-site";
import { contentSlots, fillSlot } from "../content-slots";
import { brochureWithFiles, picture } from "./brochure-with-files";

describe("the places a file fits into", async () => {
  const site = await brochureIndex(brochureWithFiles());
  const first = (image: boolean) => contentSlots(site, image).filter(({ title }) => title === "Figure drawing");

  it("are every slot of every entry, those inside lists and groups too", () => {
    expect(first(true).map(({ detail, append, current }) => [detail, append, current?.assetId])).toEqual([
      ["Course · Cover", false, "mug"], ["Course · Gallery", true, undefined], ["Course · Handout", false, undefined],
      ["Course · Teachers · 1 · Portrait", false, undefined], ["Course · Teachers · 2 · Portrait", false, "ben"],
    ]);
    expect(new Set(contentSlots(site, true).map(({ id }) => id)).size).toBe(contentSlots(site, true).length);
  });
  it("leave out picture slots for other files", () => {
    expect(first(false).map(({ detail }) => detail)).toEqual(["Course · Handout"]);
  });
  it("take the file without touching anything beside them", () => {
    const { values } = site.entry(first(true)[0]!.entry)!.record;
    const use = picture("new");
    const [cover, gallery, , , portrait] = first(true).map((slot) => fillSlot(values, slot, use));
    expect(cover).toEqual({ ...values, cover: picture("new") });
    expect(gallery).toEqual({ ...values, gallery: [picture("pen"), picture("new")] });
    expect(portrait).toEqual({ ...values, teachers: [{ name: "Ada" }, { name: "Ben", portrait: picture("new") }] });
  });
  it("keep what they say about the file that was there", () => {
    const told = { ...picture("mug"), alt: "A mug on a table", caption: "Morning" };
    expect(fillSlot({ cover: told }, { path: ["cover"], append: false }, picture("new"))).toEqual({ cover: { ...told, asset: picture("new").asset } });
  });
  it("start lists and groups that have no value yet", () => {
    expect(fillSlot({}, { path: ["gallery"], append: true }, picture("new"))).toEqual({ gallery: [picture("new")] });
    expect(fillSlot({}, { path: ["group", "cover"], append: false }, picture("new"))).toEqual({ group: { cover: picture("new") } });
  });
});
