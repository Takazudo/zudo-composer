import { signal } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, settle } from "../../test/render";
import {
  currentRailItem,
  persistRailState,
  Rail,
  RAIL_ITEMS,
  RAIL_STORAGE_KEY,
  railCounts,
  readRailState,
} from "../rail";
import type { WorkspaceCounts } from "../workspace-summary";

afterEach(() => {
  window.localStorage.removeItem(RAIL_STORAGE_KEY);
});

function counts(overrides: Partial<WorkspaceCounts> = {}): WorkspaceCounts {
  return {
    compositions: { status: "ok", value: { compositions: 6, patterns: 1, globalTemplates: 0 } },
    mappings: { status: "ok", value: { mappings: 3, blockedMappings: 0 } },
    sitemaps: { status: "ok", value: { sitemaps: 2, pages: 9, unassignedPages: 0 } },
    content: { status: "ok", value: { models: 2, entries: 5, incompleteEntries: 0 } },
    assets: { status: "ok", value: { assets: 14, bytes: 1024, byType: {} } },
    ...overrides,
  };
}

function renderRail(props: Partial<Parameters<typeof Rail>[0]> = {}) {
  return render(
    <Rail path="/" collapsed={false} onToggleCollapsed={() => undefined} {...props} />,
  );
}

describe("rail navigation model", () => {
  it("groups every authoring route once and adds the delivered site", () => {
    expect(RAIL_ITEMS.map((item) => item.id)).toEqual([
      "home",
      "content",
      "assets",
      "composer",
      "mapping",
      "sitemapper",
      "review",
      "site",
    ]);
  });

  it("resolves the current item for every in-chrome route", () => {
    expect(currentRailItem("/")?.id).toBe("home");
    expect(currentRailItem("/composer?native=1&sitemap=site&page=home")?.id).toBe("pages");
    expect(currentRailItem("/composer?provider=files&composition=home")?.id).toBe("composer");
    expect(currentRailItem("")?.id).toBe("home");
    expect(currentRailItem("/composer")?.id).toBe("composer");
    expect(currentRailItem("/assets")?.id).toBe("assets");
    expect(currentRailItem("/nowhere")).toBeNull();
  });

  it("never resolves a delivery path to the Site entry", () => {
    // Every delivery path is its own visitor document, so `/site*` can never be
    // the current route of a rendered rail.
    expect(currentRailItem("/site")).toBeNull();
    expect(currentRailItem("/site/about")).toBeNull();
  });
});

describe("rail counts", () => {
  it("maps each readable source onto its rail slot", () => {
    expect(railCounts(counts())).toEqual({
      content: 2,
      assets: 14,
      composer: 6,
      mapping: 3,
      sitemapper: 2,
    });
  });

  it("omits a slot whose source is unavailable rather than showing zero", () => {
    const partial = railCounts(counts({ assets: { status: "unavailable", error: "The Assets database is blocked." } }));
    expect(partial).not.toHaveProperty("assets");
    expect(partial.content).toBe(2);
  });

  it("omits a slot whose source is absent rather than showing zero", () => {
    const partial = railCounts(counts({ assets: { status: "absent" } }));
    expect(partial).not.toHaveProperty("assets");
    expect(partial.content).toBe(2);
  });

  it("has no counts before the summary resolves", () => {
    expect(railCounts(null)).toEqual({});
  });
});

describe("rail collapse persistence", () => {
  it("defaults to expanded and round-trips a stored choice", () => {
    expect(readRailState(window.localStorage)).toBe("expanded");
    persistRailState("collapsed", window.localStorage);
    expect(window.localStorage.getItem(RAIL_STORAGE_KEY)).toBe("collapsed");
    expect(readRailState(window.localStorage)).toBe("collapsed");
  });

  it("discards an unrecognised stored value", () => {
    window.localStorage.setItem(RAIL_STORAGE_KEY, "sideways");
    expect(readRailState(window.localStorage)).toBe("expanded");
    expect(window.localStorage.getItem(RAIL_STORAGE_KEY)).toBeNull();
  });

  it("survives a storage API that throws", () => {
    const throwing = {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
      removeItem: () => { throw new Error("denied"); },
    } as unknown as Storage;
    expect(readRailState(throwing)).toBe("expanded");
    expect(() => persistRailState("collapsed", throwing)).not.toThrow();
  });
});

describe("Rail", () => {
  it("lists arbitrary singleton/collection models and pins a provider-qualified view", async () => {
    const onPinsChange = vi.fn();
    renderRail({ onPinsChange, models: [
      { providerId: "catalog", modelId: "people", label: "People", kind: "collection", views: [{ id: "contacts", label: "Contact details" }] },
      { providerId: "editorial", modelId: "identity", label: "Site identity", kind: "single", views: [] },
    ] });
    expect(screen.getByRole("link", { name: "People" })).toHaveAttribute("href", "/content?provider=catalog&model=people");
    expect(screen.getByRole("link", { name: "Site identity" })).toHaveAttribute("href", "/content?provider=editorial&model=identity");
    fireEvent.click(screen.getByRole("button", { name: "People actions" }));
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin Contact details" }));
    await settle();
    expect(onPinsChange).toHaveBeenCalledWith([{ label: "Contact details", target: { route: "content", providerId: "catalog", modelId: "people", viewId: "contacts" } }]);
  });

  it("keeps stale pins visibly unavailable and removable without a fallback link", async () => {
    const onPinsChange = vi.fn();
    renderRail({ onPinsChange, pins: [{ label: "Old contacts", target: { route: "content", providerId: "missing", modelId: "people" } }] });
    expect(screen.getByText("Old contacts · unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Old contacts" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Old contacts pin actions" }));
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove pin" }));
    await settle();
    expect(onPinsChange).toHaveBeenCalledWith([]);
  });
  it("marks only the current route", async () => {
    renderRail({ path: "/content" });
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const current = nav.querySelectorAll('a[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("Content");
  });

  it("marks nothing on a route the chrome does not own", async () => {
    renderRail({ path: "/nowhere" });
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(0);
  });

  it("opens the Site entry in its own tab and never marks it current", async () => {
    const onNavigate = vi.fn();
    renderRail({ path: "/", onNavigate });
    const site = screen.getByRole("link", { name: "Website preview — choose preview source" });
    expect(site).toHaveAttribute("href", "/website-preview");
    expect(site).toHaveAttribute("target", "_blank");
    expect(site).toHaveAttribute("rel", "noopener");
    expect(site).not.toHaveAttribute("aria-current");
    expect(currentRailItem("/website-preview")).toBeNull();

    // The visitor document is a separate entry graph, so the click is the
    // browser's to handle and must not become an in-shell navigation.
    fireEvent.click(site);
    await settle();
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "Compositions" }));
    await settle();
    expect(onNavigate).toHaveBeenCalledWith("/composer", screen.getByRole("link", { name: "Compositions" }));
  });

  it("gives the working-preview flush a head start on pointerdown and Enter, and never on other items", async () => {
    const onBeforeNewTab = vi.fn();
    renderRail({ onBeforeNewTab });
    const site = screen.getByRole("link", { name: "Website preview — choose preview source" });
    fireEvent.pointerDown(site);
    await settle();
    expect(onBeforeNewTab).toHaveBeenCalledTimes(1);
    expect(onBeforeNewTab).toHaveBeenCalledWith(expect.objectContaining({ id: "site", href: "/website-preview" }));
    fireEvent.keyDown(site, { key: "Enter" });
    await settle();
    expect(onBeforeNewTab).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(site, { key: " " });
    await settle();
    expect(onBeforeNewTab).toHaveBeenCalledTimes(2);

    onBeforeNewTab.mockClear();
    const composer = screen.getByRole("link", { name: "Compositions" });
    fireEvent.pointerDown(composer);
    await settle();
    fireEvent.keyDown(composer, { key: "Enter" });
    await settle();
    expect(onBeforeNewTab).not.toHaveBeenCalled();
  });

  it("renders a count only where the summary supplied one", async () => {
    renderRail({ counts: { content: 2, composer: 6 } });
    const content = screen.getByRole("link", { name: "Content" });
    const assets = screen.getByRole("link", { name: "Assets" });
    expect(content.querySelector(".cms-rail__count")).toHaveTextContent("2");
    expect(assets.querySelector(".cms-rail__count")).toBeNull();
  });

  it("keeps every item accessibly named while collapsed", async () => {
    renderRail({ collapsed: true });
    for (const item of RAIL_ITEMS) {
      const name = item.accessibleName ?? item.label;
      expect(screen.getByRole("link", { name })).toHaveAttribute("title", item.label);
    }
  });

  it("labels the collapse control by the action it performs", async () => {
    const onToggleCollapsed = vi.fn();
    const collapsed = signal(false);
    renderRail({ onToggleCollapsed, collapsed });
    const collapse = screen.getByRole("button", { name: "Collapse navigation" });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(collapse.getAttribute("aria-controls")!)).toHaveAttribute("aria-label", "Main navigation");
    fireEvent.click(collapse);
    await settle();
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);

    collapsed.value = true;
    await settle();
    expect(screen.getByRole("button", { name: "Expand navigation" })).toHaveAttribute("aria-expanded", "false");
  });
});
