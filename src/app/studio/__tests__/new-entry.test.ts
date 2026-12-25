import { describe, expect, it } from "vitest";
import { createContentEntryRecord } from "../../../content/library";
import type { ContentFieldDefinition, ContentModelRecord } from "../../../content/model";
import { newEntryValues } from "../new-entry";

const fields: ContentFieldDefinition[] = [
  { id: "group", key: "group", label: "Group", required: true, kind: "choice", options: [{ value: "exams", label: "Exams" }, { value: "fees", label: "Fees" }] },
  { id: "question", key: "question", label: "Question", required: true, kind: "text" },
  { id: "order", key: "order", label: "Order", required: true, kind: "number" },
  { id: "open", key: "open", label: "Open", required: false, kind: "boolean" },
];
const at = "2026-01-01T00:00:00.000Z";
const model: ContentModelRecord = { id: "question", createdAt: at, updatedAt: at, document: { schemaVersion: 1, id: "question", name: "Question", description: "", kind: "collection", fields } };
const entry = (group: string, order: number) => createContentEntryRecord("question", { group, order }, { id: `${group}-${order}`, timestamp: at });

describe("a new Entry", () => {
  const type = { model, orderField: "order", scopeField: "group" };
  const existing = [entry("exams", 1), entry("exams", 2), entry("fees", 1)];

  it("joins the group beside it with the next number of that group", () => {
    expect(newEntryValues(type, existing, existing[2])).toEqual({ group: "fees", order: 2, open: false });
  });

  it("joins the first group when nothing is beside it", () => {
    expect(newEntryValues(type, existing)).toEqual({ group: "exams", order: 3, open: false });
    expect(newEntryValues(type, [])).toEqual({ group: "exams", order: 1, open: false });
    expect(newEntryValues({ model, orderField: undefined, scopeField: undefined }, existing)).toEqual({ open: false });
  });
});
