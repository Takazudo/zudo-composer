import { expect, it, vi } from "vitest";
import { fireEvent, render, settle } from "../../../test/render";
import { evaluateCollectionQuery, type MappingCollectionQuery } from "../../../mapping";
import { QueryExperiment } from "../query-experiment";
import { CONTENT_REF, entry, model } from "./harness";

it("compares a fifth match with the four ordered records without editing the source or the query", async () => {
  const entries = ["A", "B", "C", "D", "E"].map((id) => ({
    ...entry, id, values: { "field-title": id, "field-flag": id !== "A" },
  }));
  const query: MappingCollectionQuery = {
    publication: "include-drafts", limit: 4, conditions: [{ fieldId: "field-flag", operator: "equals", value: true }],
    sort: [{ fieldId: "field-title", direction: "asc" }],
    pins: [{ providerId: CONTENT_REF.providerId, modelId: model.id, recordId: "D" }],
  };
  const options = { model, entries, query, providerId: CONTENT_REF.providerId };
  const original = structuredClone(options);
  const applyLimit = vi.fn();
  const view = render(<QueryExperiment {...options} current={evaluateCollectionQuery(options).entries} applyLimit={applyLimit} />);
  fireEvent.click(view.getByText("Test query changes"));
  await settle();
  fireEvent.change(view.getByLabelText("Simulate a field change"), { target: { value: "0" } });
  await settle();
  expect(view.getByText("1. D")).toBeInTheDocument();
  expect(view.getByText("2. A")).toBeInTheDocument();
  expect(view.getByText("Leaves result: E")).toBeInTheDocument();
  expect(view.getByText("Was #2")).toBeInTheDocument();
  expect(applyLimit).not.toHaveBeenCalled();
  fireEvent.click(view.getByText("Reset simulation"));
  await settle();
  expect(view.getByText("Membership and order unchanged")).toBeInTheDocument();
  fireEvent.input(view.getByLabelText("Trial limit"), { target: { value: "2" } });
  await settle();
  expect(view.getByText("Leaves result: C, E")).toBeInTheDocument();
  fireEvent.click(view.getByText("Apply limit"));
  expect(applyLimit).toHaveBeenCalledWith(2);
  expect(options).toEqual(original);
});
