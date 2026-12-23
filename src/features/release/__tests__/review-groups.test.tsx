import { expect, it, vi } from "vitest";
import { render, screen, within } from "../../../test/render";
import raw from "../../../../packages/demo-webshop/site-project.json";
import type { ReleaseCheck, ReleasePlan } from "../../../site-project/api/types";
import type { SiteProject } from "../../../site-project/model";
import { createReleaseController, type ReleaseController, type ReleaseState } from "../controller";
import type { ProductionProviderIntegration } from "../../../app/provider-integration";
import { groupReleaseReview, releaseCheckOwner, type ReleaseSourceTarget } from "../review-groups";
import { ReleaseRoute } from "../release-route";

const webshop = () => structuredClone(raw) as unknown as SiteProject;
const selector = (domain: string, provider: string, collection: string, record: string) =>
  `$["providers"][${JSON.stringify(domain)}][?(@.id==${JSON.stringify(provider)})][${JSON.stringify(collection)}][?(@.id==${JSON.stringify(record)})]["values"]`;

function scenario() {
  const baseline = webshop();
  const candidate = webshop();
  const provider = candidate.providers.content[0]!;
  const lamp = provider.entries.find(({ id }) => id === "wick-lamp")!;
  lamp.values = { ...lamp.values, "products-name": "Wick Lamp II", "products-price": 99 };
  const mapping = candidate.providers.mappings[0]!.records[0]!;
  mapping.document = { ...mapping.document, name: `${mapping.document.name} (edited)` };
  const plan = {
    candidate, workingProject: candidate,
    changes: [
      { domain: "content-entry", providerId: provider.id, recordId: "wick-lamp", kind: "changed" },
      { domain: "mappings", providerId: candidate.providers.mappings[0]!.id, recordId: mapping.id, kind: "changed" },
    ],
    checks: [
      { severity: "info", code: "note", message: "Mapping is fine", path: `$.providers.mappings[0].records[0]` },
      { severity: "blocking", code: "missing-asset", message: "Lamp image is missing", path: selector("content", provider.id, "entries", "wick-lamp") },
      { severity: "blocking", code: "content-broken-reference", message: "Reference broken", path: JSON.stringify([provider.id, "field-pen", []]) },
      { severity: "blocking", code: "asset-missing", message: "Asset lock incomplete", path: "$.assetLock" },
      { severity: "info", code: "attachment", message: "Project note", path: "$.collectionAttachments" },
    ],
  } as unknown as ReleasePlan;
  return { baseline, candidate, plan, providerId: provider.id, mappingId: mapping.id };
}

it("attributes every check path format the planner emits to its owner", () => {
  const { candidate, providerId } = scenario();
  const owner = (path: string) => releaseCheckOwner({ severity: "blocking", code: "x", message: "", path }, candidate);
  expect(owner(selector("content", providerId, "entries", "wick-lamp"))).toEqual({ domain: "content-entry", providerId, recordId: "wick-lamp" });
  expect(owner(selector("content", providerId, "models", "products"))).toEqual({ domain: "content-model", providerId, recordId: "products" });
  expect(owner(`$.providers.content[0].entries[0].values`)).toEqual({ domain: "content-entry", providerId, recordId: candidate.providers.content[0]!.entries[0]!.id });
  expect(owner(`$.providers.sitemaps[0].records[0].document`)).toMatchObject({ domain: "sitemaps", recordId: candidate.providers.sitemaps[0]!.records[0]!.id });
  expect(owner(JSON.stringify([providerId, "products", []]))).toEqual({ domain: "content-model", providerId, recordId: "products" });
  expect(owner("$.assetLock")).toEqual({ domain: "assets", providerId: "assets", recordId: "" });
  expect(owner("$.providers.content[9]")).toEqual({ domain: "project", providerId: "project", recordId: "" });
  expect(owner("$")).toEqual({ domain: "project", providerId: "project", recordId: "" });
});

it("groups by owner with blocking owners and checks first, and diffs only changed values", () => {
  const { baseline, plan, mappingId } = scenario();
  const groups = groupReleaseReview(plan, baseline);
  expect(groups.map(({ owner, blocking }) => [owner.domain, owner.recordId, blocking])).toEqual([
    ["content-entry", "field-pen", 1], ["content-entry", "wick-lamp", 1], ["assets", "", 1], ["mappings", mappingId, 0], ["project", "", 0],
  ]);
  const lamp = groups.find(({ owner }) => owner.recordId === "wick-lamp")!;
  expect(lamp.label).toBe("Products / Wick Lamp II");
  expect(lamp.change).toBe("changed");
  expect(lamp.fields).toEqual([
    { key: "products-name", label: "Name", before: "Wick Lamp", after: "Wick Lamp II", fieldId: "products-name" },
    { key: "products-price", label: "Price", before: expect.any(String), after: "99", fieldId: "products-price" },
  ]);
  const mapping = groups.find(({ owner }) => owner.domain === "mappings")!;
  expect(mapping.fields.map(({ key }) => key)).toEqual(["name"]);
  expect(mapping.checks.map(({ code }) => code)).toEqual(["note"]);
  // A record with checks but no change shows no field table.
  expect(groups.find(({ owner }) => owner.recordId === "field-pen")!.fields).toEqual([]);
  // Without an activated baseline every changed value reads as new.
  expect(groupReleaseReview(plan, null).find(({ owner }) => owner.recordId === "wick-lamp")!.fields.every(({ before }) => before === null)).toBe(true);
});

it("renders owner groups with source links, field links and unchanged approve gating", () => {
  const { baseline, plan } = scenario();
  const base = createReleaseController({ workspace: { id: "owners" }, subscribeChanges: () => () => {} } as unknown as ProductionProviderIntegration, { available: true, request: vi.fn(), subscribe: () => () => {}, dispose: () => {} });
  const state: ReleaseState = { ...base.getSnapshot(), working: plan.candidate, plan: { ...plan, affected: [], planDigest: "c".repeat(64) }, reviewBaseline: baseline, phase: "reviewed" };
  const controller = { ...base, getSnapshot: () => state, subscribe: () => () => {} } as unknown as ReleaseController;
  const href = vi.fn((target: ReleaseSourceTarget | ReleaseCheck) => "domain" in target ? `/src/${target.domain}${target.fieldId ? `#${target.fieldId}` : ""}` : null);
  render(<ReleaseRoute controller={controller} href={href} />);
  const owners = screen.getAllByRole("region").filter((region) => region.classList.contains("cms-release__owner"));
  expect(owners[0]).toHaveAttribute("data-owner-domain", "content-entry");
  const lamp = screen.getByRole("region", { name: "Content entry: Products / Wick Lamp II" });
  expect(within(lamp).getByRole("link", { name: "Open source" })).toHaveAttribute("href", "/src/content-entry");
  expect(within(lamp).getByRole("link", { name: "Name" })).toHaveAttribute("href", "/src/content-entry#products-name");
  expect(within(lamp).getByRole("cell", { name: "Wick Lamp II" })).toHaveAttribute("data-diff", "after");
  expect(within(lamp).getByText("blocking")).toHaveClass("cms-chip--err");
  expect(screen.getByRole("button", { name: "Approve reviewed candidate" })).toBeDisabled();
  base.dispose();
});
