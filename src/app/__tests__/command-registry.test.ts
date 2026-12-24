// @vitest-environment node
import { expect, it } from "vitest";
import { commandMatches, paletteCommands, registerCommands, type PaletteCommand } from "../command-registry";

const command = (id: string, label: string): PaletteCommand => ({ id, label, group: "Sitemap", keywords: ["zoom"], run: () => {} });

it("registers commands until their owner leaves and replaces a repeated id", () => {
  const first = registerCommands([command("a", "Fit map"), command("b", "Copy changes")]);
  expect(paletteCommands.value.map((item) => item.id)).toEqual(["a", "b"]);
  const second = registerCommands([command("a", "Fit map again")]);
  expect(paletteCommands.value.map((item) => item.label)).toEqual(["Copy changes", "Fit map again"]);
  first();
  expect(paletteCommands.value.map((item) => item.label)).toEqual(["Fit map again"]);
  second();
  expect(paletteCommands.value).toEqual([]);
});

it("matches label, group and keywords without case", () => {
  const item = command("a", "Fit map");
  expect(commandMatches(item, "")).toBe(true);
  expect(commandMatches(item, "FIT")).toBe(true);
  expect(commandMatches(item, "sitemap")).toBe(true);
  expect(commandMatches(item, "zoom")).toBe(true);
  expect(commandMatches(item, "delete")).toBe(false);
});
