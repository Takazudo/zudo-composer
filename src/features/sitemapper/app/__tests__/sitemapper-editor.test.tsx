import { subscribeAuthoringPersistenceChanges } from "../../../../app/persistence-channels";
import { cleanup, fireEvent, render, screen, settle, waitFor, within } from "../../../../test/render";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createChromeStore } from "../../../../app/chrome-context";
import { testServices } from "../../test-support/services";
import type { ProductionProviderIntegration } from "../../../../app/provider-integration";
import { createWorkspaceSaveRegistry } from "../../../../app/workspace-sessions";
import { CONTENT_FILE_PROVIDER_DOMAIN } from "../../../../content/storage/file-provider";
import { createSequentialIdFactory } from "../../../../shared";
import { notifyPersistenceChange } from "../../../../shared/persistence-generation";
import type { CompositionCatalog } from "../../../../sitemapper/catalog";
import type { SitemapRecord, SitemapStore } from "../../../../sitemapper/library";
import { SitemapperIntegration } from "../sitemapper-integration";
import * as routeServices from "../../../../sitemapper/routes";
import { createContentModelRecord, createContentEntryRecord } from "../../../../content";
import type { MappingRecord } from "../../../../mapping";

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  Element.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute("open"); };
});
afterEach(cleanup);

const catalog: Pick<CompositionCatalog, "listCompositions" | "resolveComposition"> = {
  listCompositions: async () => ({ entries: [], failures: [] }),
  resolveComposition: async () => ({ status: "not-found" }),
};

function record(): SitemapRecord {
  return {
    id: "walk-map",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    document: {
      schemaVersion: 3, navigation: { primary: [], footer: [] },
      id: "walk-map",
      name: "Walk map",
      root: [{
        id: "home",
        title: "Home",
        source: { kind: "unassigned" },
        children: [
          { id: "about", title: "About", source: { kind: "unassigned" }, children: [] },
          { id: "contact", title: "Contact", source: { kind: "unassigned" }, children: [] },
        ],
      }],
    },
  };
}

type EditorStore = Pick<SitemapStore, "put" | "delete">;

interface Harness {
  store: EditorStore;
  chrome: ReturnType<typeof createChromeStore>;
  navigate: (href: string) => void;
}

function fakeStore(put: EditorStore["put"] = async () => {}) {
  return { put: vi.fn(put), delete: vi.fn<EditorStore["delete"]>(async () => true) };
}

function renderEditor(overrides: Partial<Harness> = {}, initialPageId?: string) {
  const store = (overrides.store ?? fakeStore()) as ReturnType<typeof fakeStore>;
  const chrome = overrides.chrome ?? createChromeStore();
  const navigate = vi.fn(overrides.navigate ?? (() => {}));
  const view = render(
      <SitemapperIntegration
        providerId="sitemap-filesystem"
        record={record()}
        store={store}
        catalog={catalog}
        initialPageId={initialPageId}
        navigate={navigate}
        idFactory={createSequentialIdFactory("page")}
        recordIdFactory={createSequentialIdFactory("map")}
        now={() => "2026-04-02T00:00:00.000Z"}
        services={testServices({ chrome })}
      />,
  );
  return { ...view, store, chrome, navigate };
}

/** The toolbar owns an "Add page" button and so does the tree's terminal row. */
function toolbar(): HTMLElement {
  return document.querySelector(".cms-editor__toolbar") as HTMLElement;
}

describe("Sitemapper editor chrome", () => {
  it.each(["home", "about"])("toolbar inserts inside selected Mapping %s, not beside it", async (selectedId) => {
    const value = record();
    const mapped = selectedId === "home" ? value.document.root[0]! : value.document.root[0]!.children[0]!;
    mapped.source = { kind: "mapping", ref: { providerId: "mapping-filesystem", recordId: "articles" }, route: { kind: "entry-field", fieldId: "slug" } };
    const oldLength = mapped.children.length, store = fakeStore();
    render(<SitemapperIntegration providerId="sitemap-filesystem" record={value} store={store} catalog={catalog} initialPageId={selectedId} idFactory={createSequentialIdFactory("nested")} services={testServices()} />);
    const add = within(toolbar()).getByRole("button", { name: "Add page" }); expect(add).toBeEnabled(); fireEvent.click(add);
    await settle();
    await waitFor(() => expect(store.put).toHaveBeenCalled());
    const saved = store.put.mock.lastCall![0].document;
    const parent = selectedId === "home" ? saved.root[0]! : saved.root[0]!.children[0]!;
    expect(parent.children).toHaveLength(oldLength + 1);
    expect(saved.root).toHaveLength(1);
    if (selectedId === "about") expect(saved.root[0]!.children).toHaveLength(2);
  });
  it.each(["entry-field", "selected-entry"] as const)("expands draft %s authoring routes with explicit preview policy", async (kind) => {
    const model = createContentModelRecord({ name: "Drafts", kind: "collection", fields: [{ id: "slug", key: "slug", label: "Slug", kind: "slug", required: true }] }, { id: "drafts" });
    const draft = createContentEntryRecord(model.id, { slug: "draft-path" }, { id: "draft" });
    const value = record(); value.document.root[0]!.children = [];
    value.document.root[0]!.source = { kind: "mapping", ref: { providerId: "mapping", recordId: "mapped" }, route: kind === "entry-field" ? { kind, fieldId: "slug" } : { kind, entry: { providerId: "content", modelId: model.id, recordId: draft.id } } };
    const mapping: MappingRecord = { id: "mapped", createdAt: draft.createdAt, updatedAt: draft.updatedAt, document: { schemaVersion: 2, id: "mapped", name: "Mapped", contentModel: { providerId: "content", recordId: model.id }, composition: { providerId: "files", recordId: "page" }, mode: { kind: "collection", query: { publication: "include-drafts", conditions: [], sort: [], pins: [], limit: 10 } }, bindings: [] } };
    const expand = vi.spyOn(routeServices, "expandSitemapRoutes");
    render(<SitemapperIntegration providerId="sitemap-filesystem" record={value} store={fakeStore()} catalog={catalog} mappingCatalog={{ list: async () => ({ status: "listed" as const, entries: [], failures: [] }), routes: { list: async () => ({ status: "listed" as const, entries: [], failures: [] }), resolveMapping: async () => ({ status: "resolved", record: mapping }), resolveDefinitionReadiness: async () => ({ status: "ready" }), resolveContentSnapshot: async () => ({ status: "resolved", model, snapshot: { model, entries: [draft], count: 1, diagnostics: [] } }) } }} services={testServices()} />);
    await waitFor(() => expect(expand).toHaveBeenCalledWith(expect.objectContaining({ policy: "authoring-preview" })));
    const result = await expand.mock.results[0]!.value;
    expect(result.routes).toHaveLength(1); expect(result.routes[0].selectedEntry.recordId).toBe("draft"); expand.mockRestore();
  });
  it("publishes its breadcrumb and save state to the application chrome", async () => {
    const { chrome } = renderEditor();

    await waitFor(() => expect(chrome.getSnapshot().breadcrumb).toEqual([
      { label: "Sitemaps", href: "/sitemapper" },
      { label: "Walk map" },
    ]));
    expect(chrome.getSnapshot().editorStatus).toEqual({ state: "saved" });

    fireEvent.click(within(toolbar()).getByRole("button", { name: "Add page" }));
    await settle();
    await waitFor(() => expect(chrome.getSnapshot().editorStatus?.state).not.toBe("saved"));
  });

  it("arms the shared unload guard only once the record is dirty", async () => {
    const listen = vi.spyOn(window, "addEventListener");
    // A write that never settles keeps the editor in its dirty state.
    const store = fakeStore(() => new Promise<void>(() => {}));
    renderEditor({ store });

    expect(listen.mock.calls.some(([type]) => type === "beforeunload")).toBe(false);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Add page" }));
    await settle();
    await waitFor(() => expect(listen.mock.calls.some(([type]) => type === "beforeunload")).toBe(true));
    listen.mockRestore();
  });

  it("selects the page a deep link names and keeps the address bar on the selection", async () => {
    renderEditor({}, "contact");
    await waitFor(() => expect(window.location.search).toContain("page=contact"));
    expect(screen.getByRole("treeitem", { name: /Contact/ })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("treeitem", { name: /About/ }));
    await settle();
    await waitFor(() => expect(window.location.search).toContain("page=about"));
  });

  it("renames a page through the shared dialog rather than a native prompt", async () => {
    const prompt = vi.fn();
    vi.stubGlobal("prompt", prompt);
    renderEditor({}, "about");

    fireEvent.click(screen.getByRole("button", { name: "More actions for About" }));
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    await settle();
    const dialog = screen.getByRole("dialog", { name: "Rename page" });
    fireEvent.input(within(dialog).getByRole("textbox", { name: "Page title" }), { target: { value: "About us" } });
    await settle();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save name" }));
    await settle();

    expect(await screen.findByRole("treeitem", { name: /About us/ })).toBeInTheDocument();
    expect(prompt).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("confirms a page deletion, counting what goes with it", async () => {
    const confirmSpy = vi.fn();
    vi.stubGlobal("confirm", confirmSpy);
    renderEditor({}, "home");

    fireEvent.click(screen.getByRole("button", { name: "More actions for About" }));
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await settle();
    const dialog = screen.getByRole("alertdialog", { name: "Delete About?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await settle();

    await waitFor(() => expect(screen.queryByRole("treeitem", { name: /About/ })).toBeNull());
    expect(confirmSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("adds a page at the index the outline's own insert row names", async () => {
    const { store } = renderEditor();
    const addRow = document.querySelector(".cms-tree-cat > .cms-tree-children > .cms-tree-add-wrap .cms-tree-add");
    fireEvent.click(addRow as HTMLElement);
    await settle();
    const input = document.querySelector(".cms-tree-add-wrap .cms-tree-inline input") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "Careers" } });
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();

    expect(await screen.findByRole("treeitem", { name: /Careers/ })).toBeInTheDocument();
    await waitFor(() => expect(store.put).toHaveBeenCalled());
    const saved = store.put.mock.calls.at(-1)![0] as SitemapRecord;
    expect(saved.document.root[0]!.children.map((child) => child.title)).toEqual(["About", "Contact", "Careers"]);
  });

  it("deletes the whole Sitemap through the overflow menu and leaves for the library", async () => {
    const { store, navigate } = renderEditor();

    fireEvent.click(screen.getByRole("button", { name: "More sitemap actions" }));
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await settle();
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Delete Walk map?" })).getByRole("button", { name: "Delete" }));
    await settle();

    await waitFor(() => expect(store.delete).toHaveBeenCalledWith("walk-map"));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/sitemapper"));
  });

  it("refreshes route expansion after an external Content persistence change without accepting stale results", async () => {
    const model = createContentModelRecord({ name: "Drafts", kind: "collection", fields: [{ id: "slug", key: "slug", label: "Slug", kind: "slug", required: true }] }, { id: "drafts" });
    const draft = createContentEntryRecord(model.id, { slug: "draft-path" }, { id: "draft" });
    const value = record();
    value.document.root[0]!.source = { kind: "mapping", ref: { providerId: "mapping", recordId: "mapped" }, route: { kind: "entry-field", fieldId: "slug" } };
    const mapping: MappingRecord = { id: "mapped", createdAt: draft.createdAt, updatedAt: draft.updatedAt, document: { schemaVersion: 2, id: "mapped", name: "Mapped", contentModel: { providerId: "content", recordId: model.id }, composition: { providerId: "files", recordId: "page" }, mode: { kind: "collection", query: { publication: "include-drafts", conditions: [], sort: [], pins: [], limit: 10 } }, bindings: [] } };
    const mappingCatalog = { list: async () => ({ status: "listed" as const, entries: [], failures: [] }), routes: { list: async () => ({ status: "listed" as const, entries: [], failures: [] }), resolveMapping: async () => ({ status: "resolved" as const, record: mapping }), resolveDefinitionReadiness: async () => ({ status: "ready" as const }), resolveContentSnapshot: async () => ({ status: "resolved" as const, model, snapshot: { model, entries: [draft], count: 1, diagnostics: [] } }) } };
    const sessions = createWorkspaceSaveRegistry();
    const integration = { sessions, workspace: { id: "workspace", metadata: vi.fn(async () => ({ metadata: { activeSitemap: { providerId: "sitemap-filesystem", recordId: "other" } } })) }, subscribeChanges: (listener: () => void, channels: readonly string[]) => subscribeAuthoringPersistenceChanges(channels, listener) } as unknown as ProductionProviderIntegration;
    const expand = vi.spyOn(routeServices, "expandSitemapRoutes");
    render(<SitemapperIntegration providerId="sitemap-filesystem" record={value} store={fakeStore()} catalog={catalog} mappingCatalog={mappingCatalog} services={testServices({ integration })} />);
    await waitFor(() => expect(expand).toHaveBeenCalledTimes(1));
    expect(integration.workspace.metadata).toHaveBeenCalledTimes(1);
    notifyPersistenceChange(CONTENT_FILE_PROVIDER_DOMAIN);
    await waitFor(() => expect(expand).toHaveBeenCalledTimes(2));
    expect(integration.workspace.metadata).toHaveBeenCalledTimes(1);
    notifyPersistenceChange("workspace");
    await waitFor(() => expect(integration.workspace.metadata).toHaveBeenCalledTimes(2));
    expand.mockRestore();
  });

  it("blocks deleting the active Sitemap before closing its save queue", async () => {
    const { store, navigate } = renderEditor();
    const sessions = createWorkspaceSaveRegistry();
    const integration = {
      sessions,
      workspace: {
        id: "workspace",
        metadata: async () => ({ metadata: { activeSitemap: { providerId: "sitemap-filesystem", recordId: "walk-map" } } }),
      },
      subscribeChanges: () => () => undefined,
    } as unknown as ProductionProviderIntegration;
    cleanup();
    render(
      <SitemapperIntegration
        providerId="sitemap-filesystem"
        record={record()}
        store={store}
        catalog={catalog}
        navigate={navigate}
        services={testServices({ integration })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "More sitemap actions" }));
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await settle();
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Delete Walk map?" })).getByRole("button", { name: "Delete" }));
    await settle();
    expect(await screen.findByText("This is the active Sitemap. Select another Sitemap as active before deleting it.")).toBeInTheDocument();
    expect(store.delete).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("route diagnostic destinations", () => {
  async function openRoutes(problem: "missing" | "collision" | "invalid-slug" | "missing-slug") {
    const single = problem === "collision";
    const model = createContentModelRecord({
      name: "Products", kind: single ? "single" : "collection",
      fields: [{ id: "product-slug", key: "slug", label: "Slug", kind: "slug", required: true }],
    }, { id: "products" });
    const item = createContentEntryRecord(model.id, problem === "missing-slug" ? {} : { "product-slug": "bad/slug" }, { id: "item" });
    const value = record();
    const [about, contact] = value.document.root[0]!.children;
    about!.slug = contact!.slug = "faq";
    about!.source = {
      kind: "mapping", ref: { providerId: "maps", recordId: "mapped" },
      route: single ? { kind: "single" } : { kind: "entry-field", fieldId: "product-slug" },
    };
    const mapping: MappingRecord = {
      id: "mapped", createdAt: item.createdAt, updatedAt: item.updatedAt,
      document: {
        schemaVersion: 2, id: "mapped", name: "Mapped", contentModel: { providerId: "shop-content", recordId: model.id },
        composition: { providerId: "files", recordId: "page" }, bindings: [],
        mode: single ? { kind: "single" } : { kind: "collection", query: { publication: "include-drafts", conditions: [], sort: [], pins: [], limit: 10 } },
      },
    };
    const resolveMapping = vi.fn(async () => problem === "missing" ? { status: "not-found" as const } : { status: "resolved" as const, record: mapping });
    const list = async () => ({ status: "listed" as const, entries: [], failures: [] });
    render(<SitemapperIntegration providerId="sitemap-filesystem" record={value} store={fakeStore()} catalog={catalog}
      mappingCatalog={{ list, routes: {
        list, resolveMapping, resolveDefinitionReadiness: async () => ({ status: "ready" }),
        resolveContentSnapshot: async () => ({ status: "resolved", model, snapshot: { model, entries: [item], count: 1, diagnostics: [] } }),
      } }} services={testServices()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Routes" }));
    await settle();
    return resolveMapping;
  }

  it("focuses Change for a missing mapping", async () => {
    await openRoutes("missing");
    fireEvent.click(await screen.findByRole("button", { name: "Inspect node" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Change…" })).toHaveFocus());
  });

  it("focuses the authored page slug for a single mapping collision", async () => {
    await openRoutes("collision");
    const collisions = await screen.findAllByRole("button", { name: /Route \/faq has 2 concrete destinations/ });
    fireEvent.click(collisions[0]!);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Slug" })).toHaveFocus());
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("About");
  });

  it.each(["invalid-slug", "missing-slug"] as const)("links %s to the exact entry field without another lookup", async (problem) => {
    const resolve = await openRoutes(problem);
    const link = await screen.findByRole("link", { name: "Edit slug · item" });
    expect(link).toHaveAttribute("href", "/content?provider=shop-content&model=products&entry=item&field=product-slug");
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
