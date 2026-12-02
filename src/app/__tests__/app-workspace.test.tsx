import { cleanup, fireEvent, render, screen, settle, settleTasks, waitFor } from "../../test/render";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { notifyRouteSelection } from "../route-intents";
import type { ProductionProviderIntegration } from "../provider-integration";
import type { AppServices } from "../services";
import { createWorkspaceSaveRegistry } from "../workspace-sessions";
import { harness, mappingRecord } from "../../features/mapping/__tests__/harness";
import { activeComponentProvider } from "../../features/composer/active-pack";
import { createAssetContentServices } from "../../features/assets";
import { AssetFieldPicker, AssetRouteContent } from "../../features/assets";
import { ContentRouteContent } from "../../features/content";
import { notifyPersistenceChange } from "../../shared/persistence-generation";
import { AUTHORING_PERSISTENCE_CHANNELS } from "../persistence-channels";
import * as releaseFeature from "../../features/release";
import { authoringFetch, installAuthoringFetch } from "../../shared/authoring-fetch";

vi.mock("../provider-integration", async (importOriginal) => ({
  ...await importOriginal<typeof import("../provider-integration")>(),
  createProductionProviderIntegration: () => { throw new Error("Inject the test workspace."); },
}));
vi.mock("../dashboard", () => ({
  Dashboard: ({ services }: { services: AppServices }) => <main><h1>Workspace {services.workspace.integration.workspace.id}</h1><input aria-label="Draft" value="draft" /><button type="button" on:click={() => void services.workspace.reset()}>Reset workspace</button></main>,
}));
vi.mock("../workspace-summary", () => ({ createWorkspaceSummary: () => ({ counts: async () => ({ content: { status: "unavailable" }, compositions: { status: "unavailable" }, mappings: { status: "unavailable" }, sitemaps: { status: "unavailable" }, assets: { status: "absent" } }), dispose: () => undefined }) }));
vi.mock("../../features/composer/chrome/composer-app", () => ({ default: () => <h1>Composition editor</h1> }));
vi.mock("../../features/content", () => ({ ContentRouteContent: vi.fn(() => <h1>Content editor</h1>) }));
vi.mock("../../features/assets", async () => {
  const { createAssetContentServices } = await import("../../assets/integration/content");
  return {
    AssetRouteContent: vi.fn(() => <h1>Asset editor</h1>),
    AssetFieldPicker: vi.fn(() => <div>Asset field picker</div>),
    versionedAssetStore: (provider: { store?: { capabilities?: { snapshot?: boolean }; snapshot?: unknown } }) => provider.store?.capabilities?.snapshot && typeof provider.store.snapshot === "function" ? provider.store : undefined,
    createAssetContentServices: vi.fn(createAssetContentServices),
  };
});
vi.mock("../../features/sitemapper", () => ({ SitemapperRouteContent: () => <h1>Sitemap editor</h1> }));
function workspace(id = "one") {
  const contentProvider = { descriptor: { id: "content-filesystem" }, store: {} };
  return {
    contentProvider,
    componentProvider: activeComponentProvider,
    sessions: createWorkspaceSaveRegistry(),
    workspace: { id, reset: vi.fn(), open: vi.fn() },
    initialization: { initialize: vi.fn(async () => ({ status: "ready" })), retry: vi.fn(async () => ({ status: "ready" })) },
    subscribeChanges: () => () => undefined,
    compositionProviders: [{ descriptor: { id: "files" } }], contentProviders: [contentProvider],
    mappingProviders: [{ descriptor: { id: "mapping-filesystem" } }], sitemapProvider: { descriptor: { id: "sitemap-filesystem" } },
    contentCatalog: { listModels: async () => ({ entries: [], failures: [] }) }, compositionCatalog: { listCompositions: async () => ({ entries: [], failures: [] }) },
  };
}
afterEach(() => { cleanup(); localStorage.clear(); window.history.replaceState(null, "", "/"); vi.clearAllMocks(); vi.unstubAllGlobals(); });
describe("application workspace lifetime", () => {
  it("shows the hosted demo notice on authoring routes and leaves local mode unchanged", async () => {
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} hostedDemo />);
    await screen.findByRole("heading", { name: "Workspace one" });
    expect(screen.getByText("Public demo of zudo-composer")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/edits and uploads stay in this browser tab and reset on reload/i);
    expect(screen.getByRole("status")).toHaveTextContent(/nothing is published/i);
    expect(screen.getByRole("status")).toHaveTextContent(/real authoring runs locally with pnpm dev/i);
    expect(screen.getByRole("status")).toHaveTextContent("Export JSON to keep your project.");

    cleanup();
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Workspace one" });
    expect(screen.queryByText("Public demo of zudo-composer")).not.toBeInTheDocument();
  });

  it("warns on closing throughout a workspace replacement and stops warning after the committed swap", async () => {
    let finish!: (value: ProductionProviderIntegration) => void;
    const integration = { ...workspace(), assetProvider: { descriptor: { id: "asset-files" } } };
    integration.workspace.reset.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const warns = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Workspace one" }); expect(warns()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
    await waitFor(() => expect(integration.workspace.reset).toHaveBeenCalledTimes(1)); expect(warns()).toBe(true);
    finish(workspace("replacement") as unknown as ProductionProviderIntegration); await settleTasks();
    await screen.findByRole("heading", { name: "Workspace replacement" });
    expect(warns()).toBe(false);
  });
  it("holds the shared replacement gate throughout save, open and committed workspace swap", async () => {
    const actual = releaseFeature.createReleaseController; let controller!: ReturnType<typeof actual>;
    const spy = vi.spyOn(releaseFeature, "createReleaseController").mockImplementation((...args) => { controller = actual(...args); return controller; });
    let finishSave!: () => void, finishOpen!: (value: unknown) => void;
    const integration = { ...workspace(), captureWorkspace: vi.fn() };
    integration.sessions.register({ feature: "Pending editor", providerId: "db" }, { flush: () => new Promise<void>((resolve) => { finishSave = resolve; }) });
    integration.workspace.reset.mockImplementation(() => new Promise((resolve) => { finishOpen = resolve; }));
    try {
      render(<App integration={integration as unknown as ProductionProviderIntegration} />); await screen.findByRole("heading", { name: "Workspace one" });
      fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
      expect(controller.getSnapshot().gateBlocked).toBe(true); await controller.review(); expect(integration.captureWorkspace).not.toHaveBeenCalled();
      finishSave(); await settleTasks(); await waitFor(() => expect(integration.workspace.reset).toHaveBeenCalledTimes(1));
      await controller.review(); expect(integration.captureWorkspace).not.toHaveBeenCalled(); expect(controller.getSnapshot().gateBlocked).toBe(true);
      finishOpen(workspace("two")); await settleTasks(); await screen.findByRole("heading", { name: "Workspace two" });
      expect(controller.getSnapshot().gateBlocked).toBe(false);
    } finally { spy.mockRestore(); }
  });
  it("adapts Content field picking and exact Asset usage locations without feature globals", async () => {
    const assetProvider = { descriptor: { id: "asset-files" }, store: { capabilities: { replace: true, snapshot: true }, snapshot: vi.fn(), upload: vi.fn() } };
    const integration = { ...workspace(), assetProvider };
    window.history.replaceState(null, "", "/content?provider=content-filesystem&model=articles");
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Content editor" });
    const contentProps = vi.mocked(ContentRouteContent).mock.lastCall![0];
    const picker = contentProps.renderAssetPicker!({ kind: "card", current: { providerId: "asset-files", assetId: "hero" }, intent: "upload", onSelect: vi.fn(), onClose: vi.fn() }) as unknown as { type: unknown; props: { provider?: unknown; kind: string; current?: unknown; intent?: unknown } };
    expect(picker.type).toBe(AssetFieldPicker);
    expect(picker.props).toMatchObject({ provider: assetProvider, kind: "card", current: { providerId: "asset-files", assetId: "hero" }, intent: "upload" });
    expect(contentProps.assetPickerCapabilities).toEqual({ upload: true });

    fireEvent.click(screen.getByRole("link", { name: "Assets" }));
    await screen.findByRole("heading", { name: "Asset editor" });
    const assetProps = vi.mocked(AssetRouteContent).mock.lastCall![0];
    expect(assetProps.usageHref!({ providerId: "content-filesystem", modelId: "articles", entryId: "entry-1", fieldId: "body", valuePath: ["cards", 2] }))
      .toBe("/content?provider=content-filesystem&model=articles&entry=entry-1&field=body&path=%2Ff%3Acards%2Fi%3A2");
    expect(assetProps.usageHref!({ providerId: "content-filesystem", modelId: "articles", entryId: "entry-1", fieldId: "hero", valuePath: [] }))
      .toBe("/content?provider=content-filesystem&model=articles&entry=entry-1&field=hero");
  });
  it("disables picker uploads when the workspace has no Asset provider", async () => {
    window.history.replaceState(null, "", "/content?provider=content-filesystem&model=articles");
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Content editor" });
    expect(vi.mocked(ContentRouteContent).mock.lastCall![0].assetPickerCapabilities).toEqual({ upload: false });
  });
  it("invalidates Asset usage on every authoring channel and on nothing else", async () => {
    const integration = workspace();
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Workspace one" });
    const subscribe = vi.mocked(createAssetContentServices).mock.lastCall![2]!;
    const listener = vi.fn(); const stop = subscribe(listener);
    try {
      notifyPersistenceChange("assets");
      notifyPersistenceChange("sidebar-preferences");
      integration.sessions.register({ feature: "Asset", providerId: "asset-files" }, { flush: async () => undefined }).changed();
      expect(listener).not.toHaveBeenCalled();
      for (const channel of AUTHORING_PERSISTENCE_CHANNELS) notifyPersistenceChange(channel);
      expect(listener).toHaveBeenCalledTimes(AUTHORING_PERSISTENCE_CHANNELS.length);
    } finally { stop(); }
    notifyPersistenceChange(AUTHORING_PERSISTENCE_CHANNELS[0]!);
    expect(listener).toHaveBeenCalledTimes(AUTHORING_PERSISTENCE_CHANNELS.length);
  });
  it.each(["rail", "portal"])("flushes real Mapping edits before %s navigation and retains failed edits", async (kind) => {
    const record = mappingRecord([]), h = harness([record]);
    const integration = { ...workspace(), mappingProvider: h.provider, mappingProviders: [h.provider], contentCatalog: h.content, mappingCompositionCatalog: h.compositions, mappingContentEntries: h.contentEntries, componentProvider: activeComponentProvider };
    window.history.replaceState(null, "", `/mapping?provider=${h.provider.descriptor.id}&mapping=${record.id}`);
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    const name = await screen.findByRole("textbox", { name: "Mapping name" });
    await settleTasks();
    fireEvent.input(name, { target: { value: "Accepted real draft" } }); fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    const put = vi.spyOn(h.provider.store, "put").mockRejectedValueOnce(new Error("save denied"));
    const follow = async () => {
      if (kind === "rail") fireEvent.click(screen.getByRole("link", { name: "Content" }));
      else {
        fireEvent.click(screen.getByRole("button", { name: "More Mapping actions" }));
        const link = await screen.findByRole("menuitem", { name: "Open in Content" });
        expect(link.closest(".cms-overlay-portal")?.parentElement).toBe(document.body);
        fireEvent.click(link);
      }
    };
    await follow();
    expect(await screen.findByRole("alert")).toHaveTextContent("save denied");
    expect(window.location.pathname).toBe("/mapping"); expect(screen.getByRole("textbox", { name: "Mapping name" })).toBe(name);
    expect(name).toHaveValue("Accepted real draft"); expect(h.records.get(record.id)?.document.name).toBe(record.document.name);
    await follow();
    await screen.findByRole("heading", { name: "Content editor" });
    expect(put).toHaveBeenCalledTimes(2); expect(h.records.get(record.id)?.document.name).toBe("Accepted real draft");
  });

  it("preserves Back/Forward destinations when a save rejects browser traversal", async () => {
    const integration = workspace();
    render(<App integration={integration as unknown as ProductionProviderIntegration} />); await screen.findByRole("heading", { name: "Workspace one" });
    fireEvent.click(screen.getByRole("link", { name: "Assets" })); await screen.findByRole("heading", { name: "Asset editor" });
    let fail = true;
    integration.sessions.register({ feature: "Asset", providerId: "asset-files" }, { flush: async () => { if (fail) throw new Error("pending upload failed"); } });
    const length = history.length;
    history.back(); await settle();
    expect(await screen.findByRole("alert")).toHaveTextContent("pending upload failed");
    expect(location.pathname).toBe("/assets"); expect(history.length).toBe(length);
    fail = false;
    history.back(); await settle(); await screen.findByRole("heading", { name: "Workspace one" }); expect(location.pathname).toBe("/");
    history.forward(); await settle(); await screen.findByRole("heading", { name: "Asset editor" }); expect(location.pathname).toBe("/assets");
  });
  it("waits for registered saves before navigation and keeps the editor mounted while waiting", async () => {
    const integration = workspace(); let finish!: () => void;
    integration.sessions.register({ feature: "Content", providerId: "content-filesystem", recordId: "draft" }, { flush: () => new Promise<void>((resolve) => { finish = resolve; }) });
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Workspace one" });
    const input = screen.getByRole("textbox");
    fireEvent.click(screen.getByRole("link", { name: "Content" }));
    expect(window.location.pathname).toBe("/"); expect(screen.getByRole("textbox")).toBe(input);
    finish(); await settleTasks();
    await screen.findByRole("heading", { name: "Content editor" }); expect(window.location.pathname).toBe("/content");
  });
  it("keeps navigation/review on the current route and surfaces provider/record save failure", async () => {
    const integration = workspace();
    integration.sessions.register({ feature: "Content", providerId: "content-filesystem", recordId: "draft" }, { flush: async () => { throw new Error("disk full"); } });
    render(<App integration={integration as unknown as ProductionProviderIntegration} />); await screen.findByRole("heading", { name: "Workspace one" });
    fireEvent.click(screen.getByRole("link", { name: "Review & release" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Content (content-filesystem / draft): disk full");
    expect(window.location.pathname).toBe("/"); expect(screen.getByRole("textbox")).toHaveValue("draft");
  });
  it("shows the page-loading overlay and marks the clicked link while a navigation flush is pending", async () => {
    const integration = workspace(); let finish!: () => void;
    integration.sessions.register({ feature: "Content", providerId: "content-filesystem", recordId: "draft" }, { flush: () => new Promise<void>((resolve) => { finish = resolve; }) });
    render(<App integration={integration as unknown as ProductionProviderIntegration} />); await screen.findByRole("heading", { name: "Workspace one" });
    const overlay = screen.getByTestId("page-loading-overlay"); const link = screen.getByRole("link", { name: "Content" });
    expect(overlay).not.toHaveAttribute("data-visible");
    fireEvent.click(link);
    await waitFor(() => expect(overlay).toHaveAttribute("data-visible"));
    expect(overlay).toHaveAttribute("aria-hidden", "false"); expect(link).toHaveAttribute("data-cms-nav-pending");
    finish(); await settleTasks();
    await screen.findByRole("heading", { name: "Content editor" });
    await waitFor(() => expect(screen.getByTestId("page-loading-overlay")).not.toHaveAttribute("data-visible")); expect(link).not.toHaveAttribute("data-cms-nav-pending");
  });
  it("keeps the overlay and link mark until the destination route's data requests drain", async () => {
    const integration = workspace();
    render(<App integration={integration as unknown as ProductionProviderIntegration} />); await screen.findByRole("heading", { name: "Workspace one" });
    let finishRead!: (response: Response) => void;
    const transport = vi.fn(() => new Promise<Response>((resolve) => { finishRead = resolve; }));
    const reset = installAuthoringFetch(transport as unknown as typeof fetch);
    try {
      const link = screen.getByRole("link", { name: "Content" });
      fireEvent.click(link);
      await screen.findByRole("heading", { name: "Content editor" });
      const read = authoringFetch("/__zudo-read");
      await waitFor(() => expect(screen.getByTestId("page-loading-overlay")).toHaveAttribute("data-visible"));
      expect(link).toHaveAttribute("data-cms-nav-pending");
      finishRead(new Response("{}")); await read; await settleTasks();
      await waitFor(() => expect(screen.getByTestId("page-loading-overlay")).not.toHaveAttribute("data-visible"));
      expect(link).not.toHaveAttribute("data-cms-nav-pending");
    } finally { reset(); }
  });
  it("keeps opening (no failure screen) while coordination is busy, then opens once it settles", async () => {
    const integration = { ...workspace(), contentCatalog: harness().content };
    let opened = false;
    const busy = { status: "error", error: Object.assign(new Error("Workspace could not be opened."), { cause: Object.assign(new Error("settling"), { code: "authoring-busy" }) }) };
    integration.initialization.initialize.mockImplementation(async () => opened ? { status: "ready" } : busy);
    integration.initialization.retry.mockResolvedValueOnce(busy as never).mockImplementation(async () => { opened = true; return { status: "ready" }; });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<App integration={integration as unknown as ProductionProviderIntegration} />);
      expect(await screen.findByRole("status")).toHaveTextContent("Opening the selected workspace…");
      await vi.advanceTimersByTimeAsync(1100); await settle();
      expect(screen.queryByRole("button", { name: "Retry opening" })).toBeNull();
      await vi.advanceTimersByTimeAsync(1100); await settle();
      await screen.findByRole("heading", { name: "Workspace one" });
      expect(integration.initialization.retry).toHaveBeenCalledTimes(2);
      expect(await screen.findByRole("link", { name: "Articles" })).toBeInTheDocument();
      expect(screen.queryByText(busy.error.message)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it("clears the page-loading overlay when a navigation or browser traversal fails", async () => {
    const integration = workspace(); let fail = false;
    render(<App integration={integration as unknown as ProductionProviderIntegration} />); await screen.findByRole("heading", { name: "Workspace one" });
    fireEvent.click(screen.getByRole("link", { name: "Assets" })); await screen.findByRole("heading", { name: "Asset editor" });
    integration.sessions.register({ feature: "Asset", providerId: "asset-files" }, { flush: async () => { if (fail) throw new Error("pending upload failed"); } });
    fail = true;
    const link = screen.getByRole("link", { name: "Review & release" });
    fireEvent.click(link);
    expect(await screen.findByRole("alert")).toHaveTextContent("pending upload failed");
    await waitFor(() => expect(screen.getByTestId("page-loading-overlay")).not.toHaveAttribute("data-visible")); expect(link).not.toHaveAttribute("data-cms-nav-pending");
    history.back(); await settle();
    await waitFor(() => expect(location.pathname).toBe("/assets"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("pending upload failed"));
    await waitFor(() => expect(screen.getByTestId("page-loading-overlay")).not.toHaveAttribute("data-visible"));
  });
  it("swaps only a successfully initialized reset replacement and retains the old integration after failure", async () => {
    const original = workspace(), replacement = workspace("two");
    original.workspace.reset.mockRejectedValueOnce(new Error("reset unavailable")).mockResolvedValueOnce(replacement);
    render(<App integration={original as unknown as ProductionProviderIntegration} />); await screen.findByRole("heading", { name: "Workspace one" });
    fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("reset unavailable"); expect(screen.getByRole("heading", { name: "Workspace one" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
    await screen.findByRole("heading", { name: "Workspace two" }); expect(original.workspace.reset).toHaveBeenCalledTimes(2);
    expect(original.initialization.retry).not.toHaveBeenCalled();
  });
  it("keeps the active Content editor when selection qualifies its own provider and switches for a different provider", async () => {
    const integration = workspace();
    const other = { descriptor: { id: "other" }, store: {} };
    integration.contentProviders.push(other);
    window.history.replaceState(null, "", "/content");
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    const initial = await screen.findByRole("heading", { name: "Content editor" });

    window.history.replaceState(null, "", "/content?provider=content-filesystem&model=articles");
    notifyRouteSelection();
    await settleTasks();
    expect(screen.getByRole("heading", { name: "Content editor" })).toBe(initial);
    expect(ContentRouteContent).toHaveBeenCalledTimes(1);

    window.history.replaceState(null, "", "/content?provider=other&model=articles");
    notifyRouteSelection();
    await settleTasks();
    expect(screen.getByRole("heading", { name: "Content editor" })).not.toBe(initial);
    expect(vi.mocked(ContentRouteContent).mock.lastCall![0].provider).toBe(other);
  });
  it("rejects an unavailable provider before mounting any record editor", async () => {
    window.history.replaceState(null, "", "/content?provider=other&model=people");
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Invalid workspace link" });
    expect(screen.queryByRole("heading", { name: "Content editor" })).toBeNull();
  });
  it("shows only a loading status while a healthy workspace is still opening", async () => {
    const integration = workspace(); let open!: () => void;
    integration.initialization.initialize.mockReturnValue(new Promise((resolve) => { open = () => resolve({ status: "ready" }); }) as never);
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    expect(await screen.findByRole("status")).toHaveTextContent("Opening the selected workspace…");
    expect(screen.queryByRole("button", { name: "Retry opening" })).toBeNull(); expect(screen.queryByRole("button", { name: "Create fresh workspace" })).toBeNull();
    open(); await settleTasks();
    await screen.findByRole("heading", { name: "Workspace one" });
  });
  it("retries opening without reseeding and exposes explicit reset recovery", async () => {
    const integration = workspace(); integration.initialization.initialize.mockResolvedValue({ status: "error", error: new Error("Reset required") } as never);
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Reset required"); expect(integration.workspace.reset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry opening" }));
    await waitFor(() => expect(integration.initialization.retry).toHaveBeenCalledOnce());
    await screen.findByRole("heading", { name: "Workspace one" }); expect(integration.workspace.reset).not.toHaveBeenCalled();
  });
  it("publishes pending state under the workspace id only once initialization resolves it", async () => {
    const channels: string[] = [];
    const posted: unknown[] = [];
    class RecordingChannel {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      constructor(readonly name: string) { channels.push(name); }
      postMessage(data: unknown) { posted.push(data); }
      close() { this.onmessage = null; }
    }
    vi.stubGlobal("BroadcastChannel", RecordingChannel);
    const integration = workspace();
    let workspaceId: string | undefined;
    Object.defineProperty(integration.workspace, "id", { get: () => workspaceId, configurable: true });
    // The id lands inside `initialize()`, as it really does, so the mount
    // effect has already run once against an undefined one.
    integration.initialization.initialize.mockImplementation((async () => { await Promise.resolve(); workspaceId = "late-one"; return { status: "ready" }; }) as never);
    const session = integration.sessions.register({ feature: "Content", providerId: "content-filesystem", recordId: "draft" }, { flush: async () => undefined });
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Workspace late-one" });
    // The mount effect had no id and opened nothing; the channel exists only
    // because the resolved id re-ran the effect. The name mirrors the private
    // `CHANNEL_NAME` in src/shared/pending-broadcast.ts.
    await waitFor(() => expect(channels).toEqual(["zudo-workspace-pending-v1"]));
    expect(posted).toEqual([]);
    session.changed(); await settleTasks();
    expect(posted).toEqual([expect.objectContaining({ type: "pending", workspaceId: "late-one", value: true })]);
  });
});
