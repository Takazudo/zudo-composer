import { cleanup, fireEvent, render, screen, settle, settleTasks, waitFor } from "../../test/render";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { notifyRouteSelection } from "../route-intents";
import { initializeHostedEditorLocale } from "../editor-locale";
import { ProviderIntegrationError, type ProductionProviderIntegration } from "../provider-integration";
import { createWorkspaceSaveRegistry } from "../workspace-sessions";
import { activeComponentProvider } from "../../features/composer/active-pack";
import { Studio, type StudioProps } from "../studio/studio";

vi.mock("../provider-integration", async (importOriginal) => ({
  ...await importOriginal<typeof import("../provider-integration")>(),
  createProductionProviderIntegration: () => { throw new Error("Inject the test workspace."); },
}));
vi.mock("../studio/studio", () => ({ Studio: vi.fn(({ services, location }: StudioProps) => <main><h1>Workspace {services.integration.workspace.id}</h1><p data-testid="address">{location}</p><input aria-label="Draft" value="draft" /></main>) }));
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
  };
}
afterEach(() => { cleanup(); localStorage.clear(); window.history.replaceState(null, "", "/"); vi.clearAllMocks(); vi.unstubAllGlobals(); });
describe("application workspace lifetime", () => {
  it("warns on closing throughout a workspace replacement and stops warning after the committed swap", async () => {
    let finish!: (value: ProductionProviderIntegration) => void;
    const integration = { ...workspace(), assetProvider: { descriptor: { id: "asset-files" } } };
    integration.workspace.reset.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    integration.initialization.initialize.mockResolvedValue({ status: "error", error: new Error("Reset required") } as never);
    const warns = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("alert"); expect(warns()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open a fresh copy" }));
    await waitFor(() => expect(integration.workspace.reset).toHaveBeenCalledTimes(1)); expect(warns()).toBe(true);
    finish(workspace("replacement") as unknown as ProductionProviderIntegration); await settleTasks();
    await screen.findByRole("heading", { name: "Workspace replacement" });
    expect(warns()).toBe(false);
  });
  it("swaps only a successfully initialized reset replacement and keeps recovery open after failure", async () => {
    const original = workspace(), replacement = workspace("two");
    original.workspace.reset.mockRejectedValueOnce(new Error("reset unavailable")).mockResolvedValueOnce(replacement);
    original.initialization.initialize.mockResolvedValue({ status: "error", error: new Error("Reset required") } as never);
    render(<App integration={original as unknown as ProductionProviderIntegration} />); expect(await screen.findByRole("alert")).toHaveTextContent("Reset required");
    fireEvent.click(screen.getByRole("button", { name: "Open a fresh copy" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("reset unavailable")); expect(screen.getByRole("button", { name: "Open a fresh copy" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open a fresh copy" }));
    await screen.findByRole("heading", { name: "Workspace two" }); expect(original.workspace.reset).toHaveBeenCalledTimes(2);
    expect(original.initialization.retry).not.toHaveBeenCalled();
  });
  it("keeps one editor mounted across all its parts", async () => {
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} />);
    const mounted = await screen.findByRole("textbox", { name: "Draft" });
    for (const [name, path] of [["Content", "/content"], ["Assets", "/assets"], ["Compositions", "/composer"], ["Sitemap", "/sitemapper"]] as const) {
      fireEvent.click(screen.getByRole("link", { name })); await settleTasks();
      expect(screen.getByTestId("address")).toHaveTextContent(path);
      expect(screen.getByRole("textbox", { name: "Draft" })).toBe(mounted);
    }
    window.history.replaceState(null, "", "/mapping?provider=mapping-filesystem&mapping=articles");
    notifyRouteSelection(); await settleTasks();
    expect(screen.getByTestId("address")).toHaveTextContent("mapping=articles");
    expect(screen.getByRole("textbox", { name: "Draft" })).toBe(mounted);
    expect(Studio).toHaveBeenCalledTimes(1);
  });
  it("moves between its parts at once while something is still being saved, and warns only when the tab closes", async () => {
    const integration = workspace();
    let finish!: () => void;
    const flush = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const upload = integration.sessions.register({ feature: "Asset upload", providerId: "asset-files" }, { flush });
    const warns = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Workspace one" });
    expect(warns()).toBe(false);
    upload.changed();
    const saved = upload.retry();
    fireEvent.click(screen.getByRole("link", { name: "Assets" })); await settle();
    expect(window.location.pathname).toBe("/assets");
    expect(screen.getByTestId("address")).toHaveTextContent("/assets");
    fireEvent.click(screen.getByRole("link", { name: "Content" })); await settle();
    expect(screen.getByTestId("address")).toHaveTextContent("/content");
    expect(flush).toHaveBeenCalledTimes(1);
    expect(warns()).toBe(true);
    finish(); await saved;
    expect(warns()).toBe(false);
  });
  it("follows Back and Forward at once", async () => {
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} />);
    const mounted = await screen.findByRole("textbox", { name: "Draft" });
    for (const name of ["Assets", "Content"]) { fireEvent.click(screen.getByRole("link", { name })); await settle(); }
    const goes = async (move: () => void, path: string) => { move(); await waitFor(() => expect(screen.getByTestId("address").textContent).toBe(path)); expect(window.location.pathname).toBe(path); };
    await goes(() => history.back(), "/assets");
    await goes(() => history.back(), "/");
    await goes(() => history.forward(), "/assets");
    expect(screen.getByRole("textbox", { name: "Draft" })).toBe(mounted);
  });
  it("leaves links alone that open another document, another tab or a download", async () => {
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "Workspace one" });
    for (const [href, attributes] of [["/site/about", {}], ["/website-preview", {}], ["/content", { target: "_blank" }], ["/content", { download: "" }], ["https://example.test/content", {}]] as const) {
      const link = document.body.appendChild(Object.assign(document.createElement("a"), { href }));
      for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value);
      // jsdom cannot follow a link; that nothing took it over is what counts.
      let taken = true;
      const last = (event: Event) => { taken = event.defaultPrevented; event.preventDefault(); };
      window.addEventListener("click", last, { once: true });
      link.click(); link.remove();
      expect(taken, href).toBe(false);
    }
    expect(window.location.pathname).toBe("/");
  });
  it("rejects an unavailable provider before mounting any record editor", async () => {
    window.history.replaceState(null, "", "/content?provider=other&model=people");
    render(<App integration={workspace() as unknown as ProductionProviderIntegration} />);
    await screen.findByRole("heading", { name: "This link does not work" });
    expect(Studio).not.toHaveBeenCalled();
  });
  it.each(["absent", "invalid", "storage"] as const)("keeps Japanese labels through a %s opening failure and retry", async (reason) => {
    const labels = initializeHostedEditorLocale(document.implementation.createHTMLDocument().documentElement, "ja-JP");
    const integration = workspace();
    let fail!: (error: Error) => void;
    integration.initialization.initialize.mockReturnValueOnce(new Promise<{ status: string }>((_, reject) => { fail = reject; }));
    const failure = (message: string) => reason === "storage" ? new Error(message)
      : new ProviderIntegrationError("source", message, true, { sourceReason: reason });
    integration.initialization.retry.mockRejectedValueOnce(failure("Host diagnostic B"));
    render(<App labels={labels} integration={integration as unknown as ProductionProviderIntegration} />);
    expect(await screen.findByText(labels.opening)).toHaveAttribute("role", "status");
    expect(labels.opening).not.toBe("Opening the project…");
    fail(failure("Host diagnostic A"));
    const problem = labels.openingProblems[reason];
    await screen.findByRole("heading", { name: problem.title });
    expect(screen.getByText(problem.text)).toBeInTheDocument();
    if (reason === "absent") expect(screen.queryByText("Host diagnostic A")).toBeNull();
    else expect(screen.getByRole("alert").textContent).toBe("Host diagnostic A");
    const replace = screen.queryByRole("button", { name: labels.openFreshCopy });
    if (reason === "storage") {
      expect(replace).toBeInTheDocument();
      expect(screen.getByText(labels.freshCopyHelp)).toBeInTheDocument();
    } else expect(replace).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: labels.retry }));
    await settleTasks();
    expect(integration.initialization.retry).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: problem.title })).toBeInTheDocument();
    if (reason === "absent") expect(screen.queryByText("Host diagnostic B")).toBeNull();
    else expect(screen.getByRole("alert").textContent).toBe("Host diagnostic B");
    fireEvent.click(screen.getByRole("button", { name: labels.retry }));
    await screen.findByRole("heading", { name: "Workspace one" });
    expect(integration.workspace.reset).not.toHaveBeenCalled();
  });
  it("shows only a loading status while a healthy workspace is still opening", async () => {
    const integration = workspace(); let open!: () => void;
    integration.initialization.initialize.mockReturnValue(new Promise((resolve) => { open = () => resolve({ status: "ready" }); }) as never);
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    expect(await screen.findByText("Opening the project…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull(); expect(screen.queryByRole("button", { name: "Open a fresh copy" })).toBeNull();
    open(); await settleTasks();
    await screen.findByRole("heading", { name: "Workspace one" });
  });
  it("retries opening without reseeding and exposes explicit reset recovery", async () => {
    const integration = workspace(); integration.initialization.initialize.mockResolvedValue({ status: "error", error: new Error("Reset required") } as never);
    render(<App integration={integration as unknown as ProductionProviderIntegration} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Reset required"); expect(integration.workspace.reset).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "The project could not be opened" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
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
