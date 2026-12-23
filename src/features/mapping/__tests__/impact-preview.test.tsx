import { signal } from "@takazudo/zfb/zudo-react";
import { expect, it } from "vitest";
import raw from "../../../../packages/demo-webshop/site-project.json";
import type { SiteProject } from "../../../site-project/model/types";
import { evaluateCollectionQuery, type MappingRecord } from "../../../mapping";
import type { MappingEditorState } from "../controller";
import { defaultImpactDraft, previewCollectionImpact } from "../impact-preview";
import { ImpactPreviewPane } from "../impact-preview-pane";
import { fireEvent, render, settle, within } from "../../../test/render";

function webshopState(): MappingEditorState {
  const project = structuredClone(raw) as unknown as SiteProject;
  const provider = project.providers.content[0]!;
  const model = provider.models.find((record) => record.id === "products")!;
  const mapping = project.providers.mappings[0]!.records.find((record) => record.id === "featured-product-cards")! as unknown as MappingRecord;
  if (mapping.document.mode.kind !== "collection") throw new Error("Expected a collection query");
  const entries = provider.entries;
  const collectionEvaluation = evaluateCollectionQuery({ model, providerId: mapping.document.contentModel.providerId, entries, query: mapping.document.mode.query });
  return { mapping, definition: { contentModel: model }, entries, entryFailure: null, collectionEvaluation } as unknown as MappingEditorState;
}

it("defaults to a fifth eligible product and shows who the four-record limit displaces", () => {
  const state = webshopState();
  const snapshot = JSON.stringify(state);
  const draft = defaultImpactDraft(state);
  expect(draft).toEqual({ entryId: "brass-rule", fieldId: "products-featured", value: true });
  const preview = previewCollectionImpact(state, draft);
  expect(preview.status).toBe("ready");
  if (preview.status !== "ready") return;
  expect(preview.before.map((row) => [row.id, row.change])).toEqual([["field-pen", "kept"], ["ledger-notebook", "kept"], ["sling-pouch", "kept"], ["wick-lamp", "displaced"]]);
  expect(preview.after.map((row) => [row.id, row.change])).toEqual([["brass-rule", "entered"], ["field-pen", "kept"], ["ledger-notebook", "kept"], ["sling-pouch", "kept"]]);
  expect(preview.summary).toMatch(/would enter; .* would be displaced\./);
  // Simulation is in memory only: the editor state, query and entries are untouched.
  expect(JSON.stringify(state)).toBe(snapshot);
});

it("reports no change when the hypothetical value keeps the record ineligible", () => {
  const preview = previewCollectionImpact(webshopState(), { entryId: "brass-rule", fieldId: "products-featured", value: false });
  expect(preview).toMatchObject({ status: "ready", summary: "No change: the result keeps the same records in the same order." });
});

it("blocks with an actionable reason and no list for partial coverage, invalid changes and blocked queries", () => {
  const state = webshopState();
  const draft = defaultImpactDraft(state)!;
  expect(previewCollectionImpact({ ...state, entryFailure: "provider timed out" }, draft)).toMatchObject({ status: "blocked", reason: "coverage", message: expect.stringContaining("provider timed out") });
  expect(previewCollectionImpact(state, { ...draft, value: "yes" })).toMatchObject({ status: "blocked", reason: "change", message: expect.stringContaining("true or false") });
  expect(previewCollectionImpact(state, { ...draft, entryId: "missing" })).toMatchObject({ status: "blocked", reason: "change" });
  const stale = { ...state, entries: [...state.entries, { ...state.entries[0]! }] };
  expect(previewCollectionImpact(stale, draft)).toMatchObject({ status: "blocked", reason: "coverage" });
  const mode = state.mapping!.document.mode;
  if (mode.kind !== "collection") throw new Error("Expected a collection query");
  const blockedQuery = { ...state, mapping: { ...state.mapping!, document: { ...state.mapping!.document, mode: { ...mode, query: { ...mode.query, sort: [{ fieldId: "gone", direction: "asc" as const }] } } } } };
  expect(previewCollectionImpact(blockedQuery, draft)).toMatchObject({ status: "blocked", reason: "query" });
});

it("renders before and after membership, lets the author change the value and never edits the query", async () => {
  const state = signal(webshopState());
  const original = JSON.stringify(state.value);
  const view = render(<ImpactPreviewPane state={state} />);
  const after = view.getByRole("region", { name: "After membership" });
  expect(within(after).getByText("Enters")).toBeTruthy();
  expect(within(view.getByRole("region", { name: "Before membership" })).getByText("Displaced")).toBeTruthy();
  fireEvent.change(view.getByRole("combobox", { name: "Impact preview value" }), { target: { value: "false" } });
  await settle();
  expect(view.getByRole("status").textContent).toContain("No change");
  expect(view.queryByText("Enters")).toBeNull();
  state.value = { ...state.value, entryFailure: "provider timed out" };
  await settle();
  expect(view.container.querySelector("[data-impact-blocked=coverage]")).toBeTruthy();
  expect(view.queryByRole("region", { name: "After membership" })).toBeNull();
  expect(JSON.stringify({ ...state.value, entryFailure: null })).toBe(original);
});
