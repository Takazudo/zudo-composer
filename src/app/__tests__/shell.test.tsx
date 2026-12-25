import type { WorkspaceServices } from "../services";
import type { ProductionProviderIntegration } from "../provider-integration";
import { subscribeAuthoringPersistenceChanges } from "../persistence-channels";
import { notifyPersistenceChange } from "../../shared/persistence-generation";
import { getScope, signal, type Child } from "@takazudo/zfb/zudo-react";
import { fireEvent, render, screen, settle, waitFor } from "../../test/render";
import "../../components/overlay/__tests__/overlay-test-environment";
import { afterEach, describe, expect, it, vi } from "vitest";
import { storeSignal } from "../../runtime";
import { bindBreadcrumb, bindEditorStatus, createChromeStore, type ChromeStore, type EditorStatus } from "../chrome-context";
import { Shell, type ShellProps } from "../shell";
import type { WorkspaceCounts, WorkspaceSummary } from "../workspace-summary";
import { createThemeController, THEME_STORAGE_KEY, type ThemeController } from "../../theme/theme";
import { readFileSync } from "node:fs";

afterEach(() => {
  document.documentElement.removeAttribute("data-theme-preference");
  document.documentElement.removeAttribute("data-theme");
  window.localStorage.removeItem(THEME_STORAGE_KEY);
  vi.unstubAllGlobals();
});

it("refreshes search models only for Content and workspace changes", async () => {
  const listModels = vi.fn(async () => ({ entries: [], failures: [] }));
  const integration = { initialization: { initialize: async () => ({ status: "ready" }) }, contentCatalog: { listModels }, subscribeChanges: (listener: () => void, channels: readonly string[]) => subscribeAuthoringPersistenceChanges(channels, listener) } as unknown as ProductionProviderIntegration;
  render(<ShellHarness summary={fakeSummary(readyCounts())} workspace={workspaceServices(integration)} />);
  await settle();
  await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
  notifyPersistenceChange("mapping");
  await settle();
  expect(listModels).toHaveBeenCalledTimes(1);
  for (const channel of ["content", "workspace"]) {
    listModels.mockClear(); notifyPersistenceChange(channel); await settle();
    await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
  }
});

it("gives percentage-height editors a definite route slot without clipping long pages", async () => {
  const shellStyles = readFileSync("src/app/shell.css", "utf8");
  const route = shellStyles.match(/\.cms-route-content\s*\{([^}]+)\}/)?.[1];
  expect(route).toMatch(/(?:^|;)\s*flex:\s*1 1 0\s*;/);
  expect(route).toMatch(/(?:^|;)\s*min-height:\s*0\s*;/);
  expect(shellStyles).toMatch(/\.cms-shell-main\s*\{[^}]*display:\s*flex/);
  expect(shellStyles).toMatch(/\.cms-shell-main\s*>\s*:not\(\.cms-route-content\)\s*\{[^}]*flex:\s*0 0 auto/);
  expect(route).not.toMatch(/overflow\s*:\s*(hidden|clip)/);
  expect(shellStyles).toMatch(/\.cms-shell-main\s*\{[^}]*overflow:\s*auto/);
});

function readyCounts(): WorkspaceCounts {
  return {
    compositions: { status: "ok", value: { compositions: 6, patterns: 1, globalTemplates: 0 } },
    mappings: { status: "ok", value: { mappings: 3, blockedMappings: 0 } },
    sitemaps: { status: "ok", value: { sitemaps: 2, pages: 9, unassignedPages: 0 } },
    content: { status: "ok", value: { models: 2, entries: 5, incompleteEntries: 0 } },
    assets: { status: "absent" },
  };
}

function fakeSummary(counts: WorkspaceCounts): WorkspaceSummary {
  return {
    counts: () => Promise.resolve(counts),
    recent: () => Promise.resolve({ records: [], unavailable: [] }),
    attention: () => {
      throw new Error("not used by the shell");
    },
    refresh: () => undefined,
  };
}

function workspaceServices(integration: ProductionProviderIntegration): WorkspaceServices {
  return { integration, navigate: async () => true, reset: async () => true, open: async () => true, busy: signal(false), error: signal(null) };
}

interface HarnessProps {
  path?: string;
  summary?: ShellProps["summary"];
  workspace?: ShellProps["workspace"];
  workspaceReady?: ShellProps["workspaceReady"];
  children?: Child;
  /** A route that publishes into the harness's chrome store. */
  route?: (chrome: ChromeStore) => Child;
}

/** Mirrors how `App` owns the theme controller and chrome store: created once, then observed. */
function ShellHarness({ path = "/", summary, workspace, workspaceReady, children, route }: HarnessProps) {
  const scope = getScope();
  const themeController: ThemeController = createThemeController({ preference: "system", resolved: "light" }, {
    root: document.documentElement,
    storage: window.localStorage,
    matchMedia: null,
    eventTarget: null,
  });
  const themeSnapshot = storeSignal(scope, themeController);
  scope.onCleanup(() => themeController.dispose());
  const chrome = createChromeStore();

  return (
    <Shell
      path={path}
      themeController={themeController}
      themeSnapshot={themeSnapshot}
      chrome={chrome}
      {...(summary ? { summary } : {})}
      {...(workspace ? { workspace } : {})}
      {...(workspaceReady === undefined ? {} : { workspaceReady })}
    >
      {route ? route(chrome) : children ?? <main>route content</main>}
    </Shell>
  );
}

function PublishingRoute({ chrome, crumbs, status }: { chrome: ChromeStore; crumbs?: { label: string; href?: string }[]; status?: EditorStatus }) {
  bindBreadcrumb(getScope(), chrome, crumbs ?? []);
  bindEditorStatus(getScope(), chrome, status ?? null);
  return <main>published route</main>;
}

describe("Shell chrome", () => {
  it("renders the primary navigation, the topbar, and the route content", async () => {
    const { container } = render(<ShellHarness path="/composer" />);
    await settle();
    expect(container.querySelector(".app-shell")).not.toBeNull();
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    expect([...nav.querySelectorAll("a")].map((link) => link.getAttribute("aria-label"))).toEqual(["Sitemap", "Content", "Assets", "Compositions"]);
    expect(nav.querySelector('a[aria-current="page"]')).toHaveAttribute("href", "/composer");
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    expect(screen.getByText("route content")).toBeInTheDocument();
  });

  it("opens workspace search on Ctrl+K and ignores composing or handled keys", async () => {
    render(<ShellHarness />);
    await settle();
    fireEvent.keyDown(document, { key: "k", ctrlKey: true, isComposing: true }); await settle();
    const handled = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }); handled.preventDefault(); fireEvent(document, handled); await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(document, { key: "k", ctrlKey: true }); await settle();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("opens workspace search while the route shows an inline dialog", async () => {
    render(<ShellHarness><main><dialog open aria-label="Page inspection">Saved page</dialog></main></ShellHarness>);
    await settle();
    fireEvent.keyDown(document, { key: "k", ctrlKey: true }); await settle();
    expect(screen.getByRole("dialog", { name: "Go to" })).toBeInTheDocument();
  });

  it.each([
    ["/", "Sitemap"],
    ["/content", "Content"],
    ["/assets", "Assets"],
    ["/composer", "Compositions"],
    ["/mapping", "Mapping rules"],
    ["/sitemapper", "Sitemap"],
    ["/nowhere", "Not found"],
  ])("falls back to the route's own crumb at %s", async (path, label) => {
    render(<ShellHarness path={path} />);
    await settle();
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumb).toHaveTextContent(label);
    expect(crumb.querySelector('[aria-current="page"]')).toHaveTextContent(label);
  });

  it("renders a published trail in place of the fallback, linking every crumb but the last", async () => {
    render(
      <ShellHarness path="/content" route={(chrome) => <PublishingRoute chrome={chrome} crumbs={[{ label: "Content", href: "/content" }, { label: "News" }]} />} />,
    );
    await settle();
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumb.querySelector("a")).toHaveAttribute("href", "/content");
    expect(crumb.querySelector("a")).toHaveTextContent("Content");
    expect(crumb.querySelector('[aria-current="page"]')).toHaveTextContent("News");
  });

  it.each([
    ["/", "Sitemap — zudo-composer"],
    ["/composer", "Compositions — zudo-composer"],
    ["/nowhere", "Not found — zudo-composer"],
  ])("titles the document after the route at %s", async (path, title) => {
    render(<ShellHarness path={path} />);
    await settle();
    expect(document.title).toBe(title);
  });

  it("titles the document after the open item and restores the prior title on unmount", async () => {
    document.title = "zudo-composer";
    const view = render(
      <ShellHarness path="/content" route={(chrome) => <PublishingRoute chrome={chrome} crumbs={[{ label: "Content", href: "/content" }, { label: "Article", href: "/content?model=article" }, { label: "Hello" }]} />} />,
    );
    await settle();
    expect(document.title).toBe("Content · Article: Hello — zudo-composer");
    view.unmount();
    await settle();
    expect(document.title).toBe("zudo-composer");
  });

  it("shows no status chip until a route publishes one", async () => {
    render(<ShellHarness path="/content" />);
    await settle();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows the published save status, its detail, and its retry action", async () => {
    const onRetry = vi.fn();
    render(
      <ShellHarness path="/content" route={(chrome) => <PublishingRoute chrome={chrome} status={{ state: "failed", detail: "Storage is full.", onRetry }} />} />,
    );
    await settle();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Save failed · Storage is full.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" })); await settle();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

});

describe("Shell theme control", () => {
  it("offers the three preferences as a single-select radio group", async () => {
    render(<ShellHarness />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Theme: System" })); await settle();

    const options = screen.getAllByRole("menuitemradio");
    expect(options.map((option) => option.textContent)).toEqual(["System", "Light", "Dark"]);
    expect(options.map((option) => option.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  });

  it("applies a chosen preference and reflects it on the trigger", async () => {
    render(<ShellHarness />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Theme: System" })); await settle();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Light" })); await settle();

    expect(document.documentElement.dataset.themePreference).toBe("light");
    expect(screen.queryByRole("menu", { name: "Theme preference" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Theme: Light" })).toHaveFocus();
  });
});

describe("Shell notifications", () => {
  it("states that the host owns delivery, offers no email controls, and keeps its focus contract", async () => {
    render(<ShellHarness />);
    await settle();
    const trigger = screen.getByRole("button", { name: "Notifications" });
    fireEvent.click(trigger); await settle();

    const panel = screen.getByRole("dialog", { name: "Notifications" });
    expect(panel).toHaveTextContent("Composer never sends email or other notifications; the host project owns delivery.");
    expect(panel).not.toHaveTextContent(/planned/i);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" }); await settle();
    expect(screen.queryByRole("dialog", { name: "Notifications" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

it("retries a failed model catalog after same-epoch authoring resume, preserving healthy catalogs", async () => {
  const listModels = vi.fn().mockRejectedValueOnce(Object.assign(new Error("Authoring read did not settle in time."), { name: "TimeoutError" })).mockResolvedValue({ entries: [], failures: [] });
  const integration = { initialization: { initialize: async () => ({ status: "ready" }) }, contentCatalog: { listModels }, subscribeChanges: () => () => {} } as unknown as ProductionProviderIntegration;
  render(<ShellHarness workspace={workspaceServices(integration)} />);
  await settle();
  await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
  await settle(); await new Promise((resolve) => setTimeout(resolve, 0));
  window.dispatchEvent(new CustomEvent("native-authoring-resumed"));
  await settle();
  await waitFor(() => expect(listModels).toHaveBeenCalledTimes(2));
  window.dispatchEvent(new CustomEvent("native-authoring-resumed"));
  await settle();
  expect(listModels).toHaveBeenCalledTimes(2);
});
