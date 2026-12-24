import { cleanup, fireEvent, render, screen, settleTasks, waitFor } from "../../../test/render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentApp } from "../content-app";
import { createContentAuthoringController } from "../controller";
import { createMemoryContentProvider } from "../fixtures";
import { createContentEntryRecord, createContentModelRecord } from "../../../content";

// Vitest runs without `globals`, so Testing Library never installs its own
// auto-cleanup and a second render would query against both trees.
afterEach(async () => {
  cleanup();
  // Provider updates can schedule after-paint work outside a flush.
  // Unmounting removes their components but does not cancel the queued RAF and
  // its timeout fallback. Let that frame and its posted effect task drain while
  // jsdom's cancelAnimationFrame still exists, before Vitest disposes the window.
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });
});

function visit(href: string): void {
  window.history.replaceState(null, "", href);
}

beforeEach(() => visit("/content"));

async function openArticles() {
  render(<ContentApp provider={createMemoryContentProvider()} />);
  await openModel();
  return entryLink();
}

async function openModel(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: /^Articles/ }));
  await modelReady();
}

async function modelReady(): Promise<void> {
  await waitFor(() => expect(screen.getByRole("button", { name: /^Articles/ })).toHaveAttribute("aria-pressed", "true"));
  await screen.findByRole("button", { name: /^Hello/ });
  await settleTasks();
}

function entryLink(): HTMLElement {
  return screen.getByRole("button", { name: /^Hello/ });
}

function unload(): boolean {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

describe("Content route intents", () => {
  it("applies the pinned view field list and retains its query identity", async () => {
    const model = createContentModelRecord({ name: "People", kind: "collection", fields: [
      { id: "title", key: "title", label: "Title", kind: "text", required: true },
      { id: "summary", key: "summary", label: "Summary", kind: "text", required: false },
      { id: "private", key: "private", label: "Private detail", kind: "text", required: false },
    ] }, { id: "people", timestamp: "2026-01-01T00:00:00.000Z" });
    model.document.presentation = { groups: [], inverses: [], views: [{ id: "contact", label: "Contact", fieldIds: ["summary"] }] };
    const entry = createContentEntryRecord(model.id, { title: "Person", summary: "Visible" }, { id: "person", timestamp: model.createdAt });
    visit("/content?provider=content-filesystem&model=people&entry=person&view=contact");
    render(<ContentApp provider={createMemoryContentProvider({ models: [model], entries: [entry] })} />);
    expect(await screen.findByRole("textbox", { name: "Summary" })).toHaveValue("Visible");
    expect(screen.queryByRole("textbox", { name: "Private detail" })).toBeNull();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("view")).toBe("contact"));
  });
  it("opens the model and Entry the link names", async () => {
    visit("/content?provider=content-filesystem&model=articles&entry=entry-1");
    render(<ContentApp provider={createMemoryContentProvider()} />);

    const title = await screen.findByRole("textbox", { name: "Entry title" });
    await waitFor(() => expect(title).toHaveValue("Hello"));
    expect(screen.getByRole("button", { name: /^Articles/ })).toHaveAttribute("aria-pressed", "true");
  });
  it("keeps an unavailable view explicit instead of rewriting it to the model route", async () => {
    visit("/content?provider=content-filesystem&model=articles&view=missing");
    render(<ContentApp provider={createMemoryContentProvider()} />);
    expect(await screen.findByText('Content view "missing" is unavailable for this model.')).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("view")).toBe("missing");
    await modelReady();
    fireEvent.click(entryLink());
    await settleTasks();
    expect(await screen.findByRole("textbox", { name: "Entry title" })).toHaveValue("Hello");
    await waitFor(() => expect(window.location.search).toBe("?provider=content-filesystem&model=articles&entry=entry-1"));
    expect(screen.queryByText('Content view "missing" is unavailable for this model.')).toBeNull();
  });

  it("reports a malformed link instead of quietly opening the bare route", async () => {
    visit("/content?provider=content-filesystem&model=articles&model=journal");
    render(<ContentApp provider={createMemoryContentProvider()} />);

    expect(await screen.findByText("This link must include one model id.")).toBeInTheDocument();
    expect(screen.getByText("Select a content type to browse entries.")).toBeInTheDocument();
    // The Content UI calls models "content types"; the directory pane is where their entries appear.
    expect(screen.getByRole("region", { name: "Editor" })).toHaveTextContent(/^Entries/);
    expect(screen.queryByText("All models")).toBeNull();
  });

  it("shows a failed recovery load alongside the route error until a successful retry", async () => {
    const provider = createMemoryContentProvider();
    visit("/content?provider=content-filesystem&model=articles&view=missing");
    render(<ContentApp provider={provider} />);
    await screen.findByText('Content view "missing" is unavailable for this model.');
    const load = vi.spyOn(provider.store, "getEntry").mockRejectedValueOnce(new Error("Entry provider temporarily unavailable."));
    await modelReady();
    fireEvent.click(entryLink());
    const failure = await screen.findByText(/Entry provider temporarily unavailable\./);
    expect(failure).toHaveTextContent('Content view "missing" is unavailable for this model.');
    expect(window.location.search).toBe("?provider=content-filesystem&model=articles&view=missing");
    fireEvent.click(entryLink());
    await settleTasks();
    expect(await screen.findByRole("textbox", { name: "Entry title" })).toHaveValue("Hello");
    await waitFor(() => expect(window.location.search).toBe("?provider=content-filesystem&model=articles&entry=entry-1"));
    expect(screen.queryByText(/Entry provider temporarily unavailable\./)).toBeNull();
    expect(screen.queryByText(/Content view "missing" is unavailable/)).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("follows the selection in the address bar, so a copied URL reopens it", async () => {
    const entry = await openArticles();
    await waitFor(() => expect(window.location.search).toBe("?provider=content-filesystem&model=articles"));

    fireEvent.click(entry);
    await waitFor(() => expect(window.location.search).toBe("?provider=content-filesystem&model=articles&entry=entry-1"));
  });
});

describe("Content navigator and toolbar", () => {
  it("withholds Add entry when the project source sets no creation limit", async () => {
    await openArticles();
    expect(screen.queryByRole("button", { name: "Add entry" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add model" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More Content actions" })).toBeNull();
  });

  it("keeps Save disabled before the first edit, with no false Saved state", async () => {
    await openArticles();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute("title", "No changes to save");
    expect(screen.queryAllByRole("status").filter((status) => /sav/i.test(status.textContent ?? ""))).toEqual([]);
    expect(unload()).toBe(false);
  });

  it("arms the unload guard and Save after a real edit", async () => {
    const provider = createMemoryContentProvider({ failWrites: true });
    const controller = createContentAuthoringController(provider);
    render(<ContentApp provider={provider} controller={controller} />);
    await openModel();
    fireEvent.click(entryLink());
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.input(title, { target: { value: "Failed edit" } });

    await waitFor(() => expect(controller.state.saveStatus).toBe("error"));
    expect(unload()).toBe(true);
    expect(screen.getByRole("button", { name: "Save" })).not.toBeDisabled();
  });

  it("renames the open Entry from the toolbar title, and the Entry list follows", async () => {
    const provider = createMemoryContentProvider();
    const controller = createContentAuthoringController(provider);
    render(<ContentApp provider={provider} controller={controller} />);
    await openModel();
    fireEvent.click(entryLink());
    const title = await screen.findByRole("textbox", { name: "Entry title" });
    await waitFor(() => expect(title).toHaveValue("Hello"));

    fireEvent.input(title, { target: { value: "Renamed from the toolbar" } });
    fireEvent.blur(title);

    await waitFor(() => expect(controller.state.entries.find((entry) => entry.id === "entry-1")?.values.title).toBe("Renamed from the toolbar"));
  });
});
