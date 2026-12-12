import { cleanup, fireEvent, render, screen, settleTasks } from "../../../test/render";
import { afterEach, describe, expect, it } from "vitest";
import { createContentEntryRecord, createContentModelRecord } from "../../../content";
import { ContentApp } from "../content-app";
import { createContentAuthoringController } from "../controller";
import { createMemoryContentProvider } from "../fixtures";

afterEach(cleanup);

const timestamp = "2026-01-01T00:00:00.000Z";

async function fixture() {
  window.history.replaceState(null, "", "/content");
  const authors = createContentModelRecord({ name: "Authors", kind: "collection", fields: [{ id: "name", key: "name", label: "Name", required: true, kind: "text" }] }, { id: "authors", timestamp });
  const articles = createContentModelRecord({ name: "Articles", kind: "collection", fields: [
    { id: "title", key: "title", label: "Title", required: true, kind: "text" },
    { id: "author", key: "author", label: "Author", required: false, kind: "reference", target: { providerId: "content-filesystem", recordId: "authors" } },
  ] }, { id: "articles", timestamp });
  const ada = createContentEntryRecord("authors", { name: "Ada" }, { id: "author-ada", timestamp });
  const quiet = createContentEntryRecord("articles", { title: "The quiet hour", author: { providerId: "content-filesystem", modelId: "authors", recordId: "author-missing" } }, { id: "article-quiet", timestamp });
  const known = createContentEntryRecord("articles", { title: "Known author", author: { providerId: "content-filesystem", modelId: "authors", recordId: "author-ada" } }, { id: "article-known", timestamp });
  const provider = createMemoryContentProvider({ models: [authors, articles], entries: [ada, quiet, known] });
  const controller = createContentAuthoringController(provider);
  await controller.initialize();
  return { provider, controller };
}

describe("Content main pane view switch", () => {
  // The browser sequence: open a model (the Entries table), then select an
  // Entry. The Entry editor replaces the table even when a reference field
  // renders an `<option>` whose label mixes text and an interpolated value.
  it("replaces the Entries table with the Entry editor when an Entry is selected", async () => {
    const { provider, controller } = await fixture();
    const view = render(<ContentApp provider={provider} controller={controller} />);
    await controller.openModel("articles");
    await settleTasks();
    expect(await screen.findByRole("table", { name: "Entries in Articles" })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("treeitem", { name: /The quiet hour/ }));
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue("The quiet hour");
    expect(screen.queryByRole("table", { name: "Entries in Articles" })).toBeNull();
    expect(screen.getByRole("option", { name: "Missing Entry · author-missing" })).toBeInTheDocument();
    // The single-reference select carries its Field's id, so the visible label names it too.
    const author = screen.getByRole("combobox", { name: "Author" });
    expect(author.id).not.toBe("");
    expect(document.querySelector(`label[for="${author.id}"]`)).toHaveTextContent("Author");

    await controller.openEntry("article-known");
    await settleTasks();
    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue("Known author");
    expect(screen.getByRole("option", { name: /^Ada · / })).toBeInTheDocument();
    expect(view.diagnostics).toEqual([]);
  });
});

it("sorts loaded entries without changing navigator order and searches numeric values", async () => {
  window.history.replaceState(null, "", "/content");
  const model = createContentModelRecord({ name: "Products", kind: "collection", fields: [
    { id: "name", key: "name", kind: "text", label: "Name", required: true },
    { id: "price", key: "price", kind: "number", label: "Price", required: true },
  ] }, { id: "products", timestamp });
  const entries = [
    createContentEntryRecord(model.id, { name: "Lamp", price: 148 }, { id: "lamp", timestamp }),
    createContentEntryRecord(model.id, { name: "Case", price: 0 }, { id: "case", timestamp }),
  ];
  const provider = createMemoryContentProvider({ models: [model], entries });
  const controller = createContentAuthoringController(provider);
  await controller.initialize();
  render(<ContentApp provider={provider} controller={controller} />);
  await controller.openModel(model.id);
  await settleTasks();
  const order = controller.state.entries.map(entry => entry.id);
  fireEvent.change(screen.getByRole("combobox", { name: "Sort loaded entries" }), { target: { value: "desc" } });
  await settleTasks();
  expect(screen.getAllByRole("row")[1]).toHaveTextContent("Lamp");
  expect(screen.getByRole("cell", { name: "0" })).toBeInTheDocument();
  expect(controller.state.entries.map(entry => entry.id)).toEqual(order);
  fireEvent.input(screen.getByRole("textbox", { name: "Search Entries" }), { target: { value: "148" } });
  await settleTasks();
  expect(screen.getAllByRole("row")).toHaveLength(2);
  await controller.openEntry("lamp");
  controller.updateEntryValue("price", 151);
  await controller.flushSessions();
  expect(controller.state.lastEditedFieldId).toBe("price");
  await controller.openEntry("case");
  expect(controller.state.lastEditedFieldId).toBeNull();
});
