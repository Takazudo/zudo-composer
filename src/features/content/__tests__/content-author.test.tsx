import { getScope, Show, computed } from "@takazudo/zfb/zudo-react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "../../../test/render";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createContentEntryRecord, createContentModelRecord, type ContentEntryRecord } from "../../../content";
import { ContentApp } from "../content-app";
import { ContentEntryAuthor } from "../content-author";
import { createContentAuthoringController, type ContentAuthoringController } from "../controller";
import { createMemoryContentProvider } from "../fixtures";
import { controllerState } from "../reactive-draft";

// Vitest runs without `globals`, so Testing Library never installs its own
// auto-cleanup and a second render would query against both trees.
afterEach(cleanup);

const STAMP = "2026-01-01T00:00:00.000Z";

/**
 * A model with one field of every kind the author draws itself. Markdown is
 * deliberately absent — it is a CodeMirror surface with its own suite, and
 * mounting one here would only make these assertions slower.
 */
function authorModel() {
  return createContentModelRecord({
    name: "Journal",
    kind: "collection",
    fields: [
      { id: "title", key: "title", label: "Title", required: true, kind: "text" },
      { id: "slug", key: "slug", label: "Slug", required: false, kind: "slug" },
      { id: "summary", key: "summary", label: "Summary", required: false, kind: "long-text" },
      { id: "rank", key: "rank", label: "Rank", required: false, kind: "number" },
      { id: "published", key: "published", label: "Published", required: false, kind: "boolean" },
      { id: "review-date", key: "reviewDate", label: "Review date", required: false, kind: "date" },
      { id: "source", key: "source", label: "Source", required: false, kind: "url" },
    ],
  }, { id: "journal", timestamp: STAMP });
}

async function openAuthoring(values: ContentEntryRecord["values"] = {}): Promise<ContentAuthoringController> {
  const model = authorModel();
  const entry = createContentEntryRecord(model.id, values, { id: "entry-1", timestamp: STAMP });
  const controller = createContentAuthoringController(createMemoryContentProvider({ models: [model], entries: [entry] }));
  await controller.initialize();
  await controller.openModel(model.id);
  await controller.openEntry(entry.id);
  return controller;
}

function useControllerState(controller: ContentAuthoringController) {
  return controllerState(getScope(), controller);
}

/** Mirrors the route's own reporter: a failed action is caught, never thrown. */
const run = (action: () => void | Promise<void>) => void Promise.resolve(action()).catch(() => undefined);

function EntryHarness({ controller }: { controller: ContentAuthoringController }) {
  const state = useControllerState(controller);
  return <Show when={computed(() => Boolean(state.value.model && state.value.entry))}>{() => <ContentEntryAuthor state={state} controller={controller} run={run} />}</Show>;
}

describe("Entry author widgets", () => {
  it("draws one real control per field kind, each named by its label", async () => {
    const controller = await openAuthoring({ title: "Hello", rank: 3 });
    render(<EntryHarness controller={controller} />);

    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Hello");
    expect(screen.getByRole("textbox", { name: "Title" })).toBeRequired();
    expect(screen.getByRole("textbox", { name: "Summary" }).tagName).toBe("TEXTAREA");
    expect(screen.getByRole("spinbutton", { name: "Rank" })).toHaveValue(3);
    expect(screen.getByRole("switch", { name: "Published" })).not.toBeChecked();
    expect(screen.getByLabelText(/^Review date/)).toHaveAttribute("type", "date");
    expect(screen.getByRole("textbox", { name: "Source" })).toHaveAttribute("type", "url");
  });

  it("writes a number as a number and an emptied number as no value at all", async () => {
    const controller = await openAuthoring({ title: "Hello", rank: 3 });
    render(<EntryHarness controller={controller} />);
    const rank = screen.getByRole("spinbutton", { name: "Rank" });

    fireEvent.input(rank, { target: { value: "12" } });
    await waitFor(() => expect(controller.state.entry?.values.rank).toBe(12));
    fireEvent.input(rank, { target: { value: "" } });
    await waitFor(() => expect(controller.state.entry?.values).not.toHaveProperty("rank"));
  });

  it("reports its id and timestamps, and claims nothing it cannot resolve", async () => {
    const controller = await openAuthoring({ title: "Hello" });
    render(<EntryHarness controller={controller} />);

    const metadata = screen.getByRole("heading", { name: "Metadata" }).parentElement!;
    expect(within(metadata).getByText("entry-1")).toBeInTheDocument();
    expect(within(metadata).getByText("Created")).toBeInTheDocument();
    expect(within(metadata).getByText("Updated")).toBeInTheDocument();
    // "Used by" is the Mapping catalogue's answer, and the inspector's Usage
    // tab is where it is resolved — the form does not invent one.
    expect(within(metadata).queryByText("Used by")).toBeNull();
  });
});

describe("Auto-derived slug", () => {
  it("starts on for an Entry with no slug yet and follows the title", async () => {
    const controller = await openAuthoring({});
    render(<EntryHarness controller={controller} />);
    expect(screen.getByRole("switch", { name: "Auto from title" })).toBeChecked();

    fireEvent.input(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Map the Moving Parts!" } });
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("map-the-moving-parts"));
    expect(controller.state.entry?.values.slug).toBe("map-the-moving-parts");
  });

  it("retires itself the moment the slug is edited by hand, and keeps what was typed", async () => {
    const controller = await openAuthoring({});
    render(<EntryHarness controller={controller} />);
    fireEvent.input(screen.getByRole("textbox", { name: "Title" }), { target: { value: "First title" } });
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("first-title"));

    fireEvent.input(screen.getByRole("textbox", { name: "Slug" }), { target: { value: "chosen-by-hand" } });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Auto from title" })).not.toBeChecked());

    fireEvent.input(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Second title" } });
    await waitFor(() => expect(controller.state.entry?.values.title).toBe("Second title"));
    expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("chosen-by-hand");
  });

  it("starts off for an Entry that already has a slug, and leaves it alone", async () => {
    const controller = await openAuthoring({ title: "Hello", slug: "hand-written" });
    render(<EntryHarness controller={controller} />);
    expect(screen.getByRole("switch", { name: "Auto from title" })).not.toBeChecked();

    fireEvent.input(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Renamed" } });
    await waitFor(() => expect(controller.state.entry?.values.title).toBe("Renamed"));
    expect(controller.state.entry?.values.slug).toBe("hand-written");
  });

  it("catches up when it is switched back on", async () => {
    const controller = await openAuthoring({ title: "Some Long Title", slug: "hand-written" });
    render(<EntryHarness controller={controller} />);

    fireEvent.click(screen.getByRole("switch", { name: "Auto from title" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Slug" })).toHaveValue("some-long-title"));
  });
});

describe("Content pane header", () => {
  beforeEach(() => window.history.replaceState(null, "", "/content?provider=content-filesystem&model=articles&entry=entry-1"));

  it("carries completeness beside the record's chips instead of a panel in the form", async () => {
    render(<ContentApp provider={createMemoryContentProvider()} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Entry title" })).toHaveValue("Hello"));

    const completeness = document.querySelector(".sg-content-completeness")!;
    expect(completeness).toHaveTextContent("Complete");
    expect(completeness.closest(".cms-pane__header")).not.toBeNull();

    fireEvent.input(screen.getByRole("textbox", { name: "Title" }), { target: { value: "" } });
    await waitFor(() => expect(document.querySelector(".sg-content-completeness")).toHaveTextContent("Incomplete draft · 1 missing"));
  });

});
