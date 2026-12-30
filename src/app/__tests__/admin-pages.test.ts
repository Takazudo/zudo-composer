import { describe, expect, it } from "vitest";
import { composer } from "../../../server/config/config";
import { currentDestination, navigationFor } from "../destinations";

const inventory = { id: "inventory", label: "Inventory", icon: "layers", prefix: "/inventory/", module: "example/inventory", permissions: ["stock.read"] } as const;
const reports = { id: "reports", label: "Reports", icon: "files", prefix: "/tools/reports", module: "example/reports", permissions: ["reports.read"] } as const;
const resolve = (...adminPages: unknown[]) => composer({ pack: "example/components", adminPages } as Parameters<typeof composer>[0], { env: {} });

describe("host admin pages", () => {
  it("keeps the existing routes, including search-only Mapping, without registration", () => {
    const { primary, all } = navigationFor();
    expect(primary.map(page => page.href)).toEqual(["/sitemapper", "/content", "/assets", "/composer"]);
    expect(all.at(-1)?.href).toBe("/mapping");
    expect(currentDestination("/")?.href).toBe("/sitemapper");
    expect(currentDestination("/inventory")).toBeNull();
  });

  it("selects a section and its descendants by segment without leaking config into settings", () => {
    const config = resolve(inventory, reports);
    expect(config.settings).not.toHaveProperty("adminPages");
    const nav = navigationFor(config.adminPages);
    expect(nav.primary.slice(-2).map(page => page.href)).toEqual(["/inventory", "/tools/reports"]);
    for (const path of ["/inventory", "/inventory/", "/inventory/42?from=list#count"]) {
      expect(currentDestination(path, nav)?.label).toBe("Inventory");
    }
    expect(currentDestination("/tools/reports/weekly", nav)?.label).toBe("Reports");
    expect(currentDestination("/inventory-old", nav)).toBeNull();
    expect(currentDestination("/content/custom", nav)).toBeNull();
  });

  it.each(["/", "", "/CONTENT/", "/mapping/child", "/composer/preview", "/assets", "/sitemapper", "/site/about", "/website-preview", "/uploaded-assets", "/api", "/__zudo_composer_site_files", "//example", "/bad//path", "/bad/../content", "/%63ontent", "/bad%2froute", "/bad?x", "/bad#link", "/bad\\path"])("rejects %j before startup", prefix => {
    expect(() => resolve({ ...inventory, prefix })).toThrow(/adminPages/);
  });

  it("refuses ambiguous or malformed declarations", () => {
    for (const invalid of [
      { id: "inventory" }, { id: "mapping" }, { prefix: "/inventory/" }, { prefix: "/inventory/low" },
      { module: "./file" }, { module: "example/src/private" }, { module: "example/../file" },
      { icon: "bogus" }, { label: "" }, { permissions: [] }, { permissions: [null] }, { permissions: Array(1) },
    ]) expect(() => resolve(inventory, { ...reports, ...invalid })).toThrow(/adminPages/);
    expect(() => resolve(reports, { ...inventory, prefix: "/tools" })).toThrow(/adminPages/);
  });
});
