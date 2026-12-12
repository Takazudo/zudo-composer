import { fireEvent, render, screen, settle, settleTasks, waitFor } from "../../../test/render";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createContentEntryRecord, createContentModelRecord } from "../../../content";
import type { ContentPreviewSource, ContentPreviewState } from "../preview-source";

const hostMode = vi.hoisted(() => ({ enabled: false }));
vi.mock("../../delivery/host-preview-policy", () => ({ get hostDocumentPreviewConfigured() { return hostMode.enabled; } }));
vi.mock("../../native-editing/session", () => ({ nativeContentRead: vi.fn(), nativeEditingAvailable: false }));
const previewHost = vi.hoisted(() => vi.fn());
vi.mock("../../composer/preview/composition-preview-host", async () => {
  const { computed, h } = await import("@takazudo/zfb/zudo-react");
  const { read } = await import("../../../components/reactive");
  return { CompositionPreviewHost: (props: { enlargeable?: boolean; document: unknown }) => { previewHost(props); return h("div", { "data-enlargeable": String(props.enlargeable) }, computed(() => (read(props.document as never) ? "Rendered draft" : "Empty preview"))); } };
});

import { createMappingRecord } from "../../../mapping";
import { signal } from "@takazudo/zfb/zudo-react";
import { ContentPreviewPane } from "../content-preview-pane";

afterEach(() => { hostMode.enabled = false; previewHost.mockClear(); });

const stamp = "2026-08-30T00:00:00.000Z";
const model = createContentModelRecord({ name: "Articles", kind: "collection", fields: [{ id: "body", key: "body", label: "Body", required: true, kind: "markdown" }] }, { id: "articles", timestamp: stamp });
const entry = createContentEntryRecord(model.id, { body: "## Unsaved draft" }, { id: "draft", timestamp: stamp });

function sourceFixture(configure?: (ready: ContentPreviewState) => void) {
  const listeners = new Set<(state: ContentPreviewState) => void>();
  const idle: ContentPreviewState = { phase: "idle", requestRevision: 0, entryRevision: 0, modelRef: null, candidates: [], selectedRef: null, evaluation: null, document: null, context: null, failures: [], message: "Idle" };
  const ready: ContentPreviewState = {
    ...idle, phase: "ready", modelRef: { providerId: "content-filesystem", recordId: model.id }, selectedRef: { providerId: "mapping-filesystem", recordId: "map one" },
    candidates: [
      { ref: { providerId: "mapping-filesystem", recordId: "map one" }, providerLabel: "Browser mappings", summary: { id: "map one", name: "Article page", createdAt: stamp, updatedAt: stamp, bindingCount: 1 }, status: "ready", diagnostics: [] },
      { ref: { providerId: "mapping-filesystem", recordId: "broken" }, providerLabel: "Browser mappings", summary: { id: "broken", name: "Broken page", createdAt: stamp, updatedAt: stamp, bindingCount: 1 }, status: "broken", diagnostics: [{ scope: "definition", code: "source-field-missing", severity: "blocking", message: "Body is missing.", bindingId: "binding" }] },
    ],
    document: { schemaVersion: 2, id: "page", name: "Article page", root: [] },
    context: { mapping: { ref: { providerId: "mapping-filesystem", recordId: "map one" }, id: "map one", name: "Article page" }, composition: { providerId: "composer-files", recordId: "page", id: "page", name: "Article page" }, contentModel: { ref: { providerId: "content-filesystem", recordId: model.id }, id: model.id, name: model.document.name }, entry: { providerId: "content-filesystem", modelId: model.id, entryId: entry.id }, appliedBindingCount: 1, appliedBindings: [{ bindingId: "binding", sourceFieldId: "body", target: { nodeId: "prose", prop: "markdown" }, value: "## Unsaved draft" }], unchangedStaticCount: 2, diagnostics: [] },
    message: "Preview is current.",
  };
  configure?.(ready);
  const source = {
    state: idle,
    subscribe(listener: (state: ContentPreviewState) => void) { listeners.add(listener); listener(source.state); return () => listeners.delete(listener); },
    async load() { source.state = ready; for (const listener of listeners) listener(ready); return ready; },
    evaluate: vi.fn(() => ready), select: vi.fn(() => ready), dispose: vi.fn(),
  };
  return source as unknown as ContentPreviewSource;
}

describe("ContentPreviewPane", () => {
  it("chooses a Mapping to render through, disabling the blocked ones, and enlarges the draft", async () => {
    const source = sourceFixture();
    render(<ContentPreviewPane providerId="content-filesystem" model={model} entry={entry} entryName="Unsaved draft" componentProvider={{} as never} createPreviewSource={() => source} />);
    await settleTasks();

    const render_through = await screen.findByRole("combobox", { name: "Render through" });
    expect(render_through).toHaveAccessibleDescription(/content-filesystem \/ draft/);
    expect(screen.getByRole("option", { name: /Broken page — blocked/ })).toBeDisabled();
    await waitFor(() => expect(previewHost).toHaveBeenCalled());
    expect(screen.getByText("Rendered draft")).toHaveAttribute("data-enlargeable", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Preview is current. · 1 binding applied");
  });

  it("names the applied bindings and the exact Mapping URL on the Mapping tab", async () => {
    const source = sourceFixture();
    render(<ContentPreviewPane providerId="content-filesystem" model={model} entry={entry} entryName="Unsaved draft" componentProvider={{} as never} createPreviewSource={() => source} />);

    fireEvent.click(await screen.findByRole("tab", { name: /^Mapping/ }));
    await settle();
    const link = screen.getByRole("link", { name: "Open Mapping" });
    expect(link).toHaveAttribute("href", "/mapping?provider=mapping-filesystem&mapping=map%20one");
    expect(screen.getByText(/Composition: composer-files \/ Article page/)).toBeInTheDocument();
    expect(screen.getByText("Body → prose.markdown")).toBeInTheDocument();
    expect(screen.getByText(/2 bindings left the Composition/)).toBeInTheDocument();
  });

  it("lists every Mapping that references the model on the Usage tab", async () => {
    const source = sourceFixture();
    render(<ContentPreviewPane providerId="content-filesystem" model={model} entry={entry} entryName="Unsaved draft" componentProvider={{} as never} createPreviewSource={() => source} />);

    fireEvent.click(await screen.findByRole("tab", { name: /^Usage/ }));
    await settle();
    expect(screen.getByRole("link", { name: "Article page" })).toHaveAttribute("href", "/mapping?provider=mapping-filesystem&mapping=map%20one");
    expect(screen.getByRole("link", { name: "Broken page" })).toBeInTheDocument();
    expect(screen.getByText("blocked")).toBeInTheDocument();
  });
});

it("keeps Mapping metadata but never mounts the zudo-react fragment renderer for a host document pack", async () => {
 hostMode.enabled = true; const source = sourceFixture();
 render(<ContentPreviewPane providerId="content-filesystem" model={model} entry={entry} entryName="Draft" saveStatus="dirty" componentProvider={{} as never} createPreviewSource={() => source}/>);
 await screen.findByRole("combobox", {name: "Mapping definition"});
 expect(previewHost).not.toHaveBeenCalled();expect(screen.getByText("Saved page preview")).toBeInTheDocument();expect(screen.getByText(/standalone Mapping fragments are unsupported/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole("tab",{name:/^Mapping/}));await settle();expect(screen.getByRole("link",{name:"Open Mapping"})).toHaveAttribute("href","/mapping?provider=mapping-filesystem&mapping=map%20one");
});

it("tracks edited field identity separately from labels and retains a partial scan warning", async () => {
  const product = createContentModelRecord({ name: "Products", kind: "collection", fields: [
    { id: "f1", key: "name", label: "Name", required: true, kind: "text" },
    { id: "f2", key: "price", label: "Price", required: true, kind: "number" },
  ] }, { id: "products", timestamp: stamp });
  const lamp = createContentEntryRecord(product.id, { f1: "Lamp", f2: 151 }, { id: "lamp", timestamp: stamp });
  const field = signal("f1");
  const source = sourceFixture(state => {
    state.failures = [{ scope: "catalog", message: "Other provider unavailable" }];
    state.candidates = state.candidates.slice(0, 1).map(candidate => ({
      ...candidate, definition: {
        status: "ready", targets: [], bindings: [], diagnostics: [],
        mapping: createMappingRecord({ id: "card", name: "Card", createdAt: stamp,
          contentModel: { providerId: "content-filesystem", recordId: product.id },
          composition: { providerId: "files", recordId: "product-card" },
          bindings: [{ id: "price-binding", sourceFieldId: "f2", target: { nodeId: "card", prop: "amount" }, transform: { kind: "identity" } }],
        }),
      },
    }));
  });
  render(<ContentPreviewPane providerId="content-filesystem" model={product} entry={lamp} entryName="Lamp" usageFieldId={field} componentProvider={{} as never} createPreviewSource={() => source} />);
  fireEvent.click(await screen.findByRole("tab", { name: /^Usage/ }));
  await settle();
  expect(screen.getByRole("alert")).toHaveTextContent("Other provider unavailable");
  expect(screen.queryByRole("link", { name: "Article page" })).toBeNull();
  field.value = "f2";
  expect(await screen.findByRole("link", { name: /lamp.price/ })).toHaveAttribute("href", expect.stringContaining("field=f2"));
  expect(screen.getByText("price → card.amount")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "product-card" })).toHaveAttribute("href", "/composer?provider=files&composition=product-card");
});
