import { getScope, type Child } from "@takazudo/zfb/zudo-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../components/overlay/__tests__/overlay-test-environment";
import { storeSignal } from "../../runtime";
import { brochurePack, brochureSite } from "../../test/brochure-site";
import { openStudio } from "../../test/open-studio";
import { fireEvent, render, screen, settle, waitFor, within } from "../../test/render";
import { createComposerComponentProvider } from "../../features/composer/component-provider";
import { createThemeController, THEME_STORAGE_KEY } from "../../theme/theme";
import { createFrameState, type FrameState } from "../frame/frame-state";
import type { HostAccount } from "../provider-integration";
import { Shell, type ShellProps } from "../shell";
import type { StudioState } from "../studio/studio-state";

const root = document.documentElement;

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => {
  root.removeAttribute("data-theme-preference");
  root.removeAttribute("data-theme");
  window.localStorage.removeItem(THEME_STORAGE_KEY);
});

/** Owns the theme and the frame the way `App` does. */
function ShellHarness({ path = "/sitemapper", frame, children, ...props }: Partial<Omit<ShellProps, "themeController" | "themeSnapshot" | "frame">> & { frame?: FrameState }): Child {
  const scope = getScope();
  const themeController = createThemeController({ preference: "system", resolved: "light" }, { root, storage: window.localStorage, matchMedia: null, eventTarget: null });
  scope.onCleanup(() => themeController.dispose());
  return (
    <Shell path={path} themeController={themeController} themeSnapshot={storeSignal(scope, themeController)} frame={frame ?? createFrameState(scope)} site={null} navigate={() => {}} {...props}>
      {children ?? <main><h1>Destination</h1><input aria-label="Title" /></main>}
    </Shell>
  );
}

const press = (init: KeyboardEventInit, target: Element = document.body) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

describe("Shell", () => {
  it("puts the four destinations, search and help above the destination", async () => {
    render(<ShellHarness path="/content?provider=content-filesystem&model=articles" />);
    await settle();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Sitemap", "Content", "Assets", "Compositions"]);
    expect(within(nav).getAllByRole("link").every((link) => link.querySelector("svg") !== null)).toBe(true);
    expect(within(nav).getByRole("link", { current: "page" })).toHaveTextContent("Content");
    expect(screen.getByRole("button", { name: "Search pages and content" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Help" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Destination" })).toBeInTheDocument();
  });

  it("keeps the demo line closed once it was dismissed, and its words in the guide", async () => {
    const resetDemo = async () => null;
    const first = render(<ShellHarness hostedDemo resetDemo={resetDemo} />);
    await settle();
    expect(first.getByRole("complementary", { name: "Public demo of zudo-composer" })).toHaveTextContent(/Public demo of zudo-composer\. Edits and uploads stay in this browser/);
    fireEvent.click(first.getByRole("button", { name: "Dismiss" }));
    await settle();
    expect(first.queryByRole("complementary", { name: "Public demo of zudo-composer" })).toBeNull();
    first.unmount();
    render(<ShellHarness hostedDemo resetDemo={resetDemo} />);
    await settle();
    expect(screen.queryByRole("complementary", { name: "Public demo of zudo-composer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    await settle();
    expect(screen.getByRole("dialog", { name: "Guide" })).toHaveTextContent(/Nothing is published/);
  });

  it("starts a demo over from its guide, once that is confirmed", async () => {
    const resetDemo = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce("This browser refused.").mockResolvedValueOnce(null);
    render(<ShellHarness hostedDemo resetDemo={resetDemo} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    await settle();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Guide" })).getByRole("button", { name: "Reset this demo" }));
    await settle();
    expect(screen.queryByRole("dialog", { name: "Guide" })).toBeNull();
    expect(resetDemo).not.toHaveBeenCalled();
    const confirm = () => fireEvent.click(within(screen.getByRole("alertdialog", { name: "Reset this demo?" })).getByRole("button", { name: "Reset demo" }));
    confirm();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This browser refused."));
    confirm();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(resetDemo).toHaveBeenCalledTimes(2);
  });

  it("says that edits end with the page where the browser keeps nothing", async () => {
    render(<ShellHarness hostedDemo />);
    await settle();
    expect(screen.getByRole("complementary", { name: "Public demo of zudo-composer" })).toHaveTextContent("Edits and uploads last until you reload this page.");
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    await settle();
    expect(screen.queryByRole("button", { name: "Reset this demo" })).toBeNull();
  });

  it("says nothing about a demo in a local workspace", async () => {
    render(<ShellHarness />);
    await settle();
    expect(screen.queryByRole("complementary", { name: "Public demo of zudo-composer" })).toBeNull();
  });
});

describe("Appearance", () => {
  it("switches between light and dark from the bar", async () => {
    render(<ShellHarness />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
    await settle();
    expect([root.dataset.theme, root.dataset.themePreference]).toEqual(["dark", "dark"]);
    fireEvent.click(screen.getByRole("button", { name: "Switch to light mode" }));
    await settle();
    expect([root.dataset.theme, root.dataset.themePreference]).toEqual(["light", "light"]);
  });

  it("follows the system until the author chooses, and can go back to it from the guide", async () => {
    render(<ShellHarness />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    await settle();
    const choices = within(screen.getByRole("radiogroup", { name: "Appearance" }));
    expect(choices.getAllByRole("radio").map((choice) => choice.getAttribute("aria-checked") ?? String((choice as HTMLInputElement).checked))).toEqual(["false", "false", "true"]);
    fireEvent.click(choices.getByRole("radio", { name: "Match system" }));
    await settle();
    expect(root.dataset.themePreference).toBe("system");
  });
});

describe("Account", () => {
  const account: HostAccount = { links: [{ label: "Team", href: "/team" }, { label: "Sign out", href: "/signout", method: "post" }] };
  const submitted = vi.fn();
  beforeEach(() => {
    submitted.mockClear();
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) { submitted(this.method, this.getAttribute("action")); });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("has no button where nobody signs in", async () => {
    render(<ShellHarness />);
    await settle();
    expect(screen.queryByRole("button", { name: "Account" })).toBeNull();
  });

  it("leads to the host's pages from the bar, and changes something only with a form", async () => {
    render(<ShellHarness account={account} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    await settle();
    const menu = within(screen.getByRole("menu", { name: "Account" }));
    expect(menu.getAllByRole("menuitem").map((item) => [item.textContent, item.getAttribute("href")])).toEqual([["Team", "/team"], ["Sign out", null]]);
    fireEvent.click(menu.getByRole("menuitem", { name: "Sign out" }));
    await settle();
    expect(submitted.mock.calls).toEqual([["post", "/signout"]]);
  });

  it("offers the same in search, for windows whose bar has no room for the button", async () => {
    await openStudio(brochureSite(), {
      pack: createComposerComponentProvider(brochurePack),
      children: (studio) => <ShellHarness site={studio.site} frame={studio.frame} account={account} />,
    });
    press({ key: "k", ctrlKey: true });
    await settle();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Sign out/ }));
    await settle();
    expect(submitted.mock.calls).toEqual([["post", "/signout"]]);
  });
});

it("says in the guide that the host owns notifications, without asking for anything", async () => {
  render(<ShellHarness />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Help" }));
  await settle();
  const guide = screen.getByRole("dialog", { name: "Guide" });
  expect(guide).toHaveTextContent("Composer never sends email or other notifications; the host project owns delivery.");
  expect(within(guide).queryByRole("textbox")).toBeNull();
  expect(within(guide).queryByRole("checkbox")).toBeNull();
});

describe("Search", () => {
  const open = async (navigate = vi.fn()) => {
    await openStudio(brochureSite(), {
      pack: createComposerComponentProvider(brochurePack),
      children: (studio) => <ShellHarness site={studio.site} frame={studio.frame} navigate={navigate} />,
    });
    return navigate;
  };

  it.each([["⌘K", { key: "k", metaKey: true }], ["Ctrl+K", { key: "k", ctrlKey: true }], ["/", { key: "/" }]])("opens with %s", async (_name, init) => {
    await open();
    expect(press(init).defaultPrevented).toBe(true);
    await settle();
    expect(screen.getByRole("searchbox", { name: /^Search / })).toBeInTheDocument();
  });

  it("leaves a slash to the field being typed in, and keys of an input method alone", async () => {
    await open();
    expect(press({ key: "/" }, screen.getByRole("textbox", { name: "Title" })).defaultPrevented).toBe(false);
    expect(press({ key: "k", ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false);
    await settle();
    expect(screen.queryByRole("searchbox")).toBeNull();
    press({ key: "k", ctrlKey: true }, screen.getByRole("textbox", { name: "Title" }));
    await settle();
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
  });

  it("finds pages and Entries, and opens the first result with Enter", async () => {
    const navigate = await open();
    press({ key: "k", ctrlKey: true });
    await settle();
    const field = screen.getByRole("searchbox");
    fireEvent.input(field, { target: { value: "oil" } });
    await settle();
    const dialog = within(screen.getByRole("dialog"));
    await waitFor(() => expect(dialog.getAllByRole("link").map((link) => link.getAttribute("href")!)).toEqual(expect.arrayContaining([expect.stringContaining("entry=course-2"), expect.stringContaining("page=")])));
    fireEvent.keyDown(field, { key: "Enter" });
    await settle();
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining("entry=course-2"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers the Content of the page that is open before anything is typed, and of the home page until one was", async () => {
    let studio!: StudioState;
    await openStudio(brochureSite(), {
      at: "/content", pack: createComposerComponentProvider(brochurePack),
      children: (state) => { studio = state; return <ShellHarness site={state.site} frame={state.frame} />; },
    });
    const offered = async () => {
      press({ key: "k", ctrlKey: true });
      await settle();
      const dialog = within(screen.getByRole("dialog"));
      const shown = [dialog.getAllByRole("heading", { level: 3 })[0]!.textContent, ...dialog.getAllByRole("link").map((link) => new URL(link.getAttribute("href")!, location.href).searchParams.get("entry")).filter(Boolean)];
      fireEvent.click(dialog.getByRole("button", { name: "Close" }));
      await settle();
      return shown;
    };
    expect(await offered()).toEqual(["Home", "home-copy"]);
    studio.openPage("/courses/oil-painting");
    await settle();
    expect(await offered()).toEqual(["Oil painting", "course-2"]);
  });

  it("passes over a list of the page that holds nothing yet", async () => {
    const site = brochureSite();
    const provider = site.providers.content[0]!;
    provider.entries = provider.entries.filter(({ modelId }) => modelId !== "course");
    site.collectionAttachments[0]!.target = { nodeId: "home-splash", slotId: "art" };
    await openStudio(site, {
      at: "/content", pack: createComposerComponentProvider(brochurePack),
      children: (state) => <ShellHarness site={state.site} frame={state.frame} />,
    });
    press({ key: "k", ctrlKey: true });
    await settle();
    expect(within(screen.getByRole("dialog")).getAllByRole("link")[0]!.getAttribute("href")).toContain("entry=home-copy");
  });

  it("opens the guide and changes the appearance, for windows whose bar has no room for the buttons", async () => {
    await open();
    const run = async (name: RegExp) => {
      press({ key: "k", ctrlKey: true });
      await settle();
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name }));
      await settle();
    };
    await run(/^Switch between light and dark/);
    expect(root.dataset.theme).toBe("dark");
    await run(/^Open the guide/);
    expect(screen.getByRole("dialog", { name: "Guide" })).toBeInTheDocument();
  });

  it("says when nothing matches", async () => {
    await open();
    press({ key: "/" });
    await settle();
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "no such thing" } });
    await vi.waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("No pages or entries found"));
  });

  it("does not call a content rule missing while a large site's rules are still being read", async () => {
    await open();
    let now = performance.now();
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 20));
    try {
      press({ key: "/" });
      await settle();
      fireEvent.input(screen.getByRole("searchbox"), { target: { value: "open courses content rule" } });
      await settle();
      const dialog = within(screen.getByRole("dialog"));
      expect(dialog.getByRole("status")).toHaveTextContent("Reading the project…");
      await vi.waitFor(() => expect(dialog.getAllByRole("link").length).toBeGreaterThan(0));
      expect(dialog.queryByRole("status")).toBeNull();
    } finally { clock.mockRestore(); }
  });
});
