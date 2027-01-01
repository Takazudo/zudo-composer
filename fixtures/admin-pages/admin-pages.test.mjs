import { h } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../src/components/overlay/__tests__/overlay-test-environment";
import { App } from "../../src/App";
import { createWorkspaceSaveRegistry } from "../../src/app/workspace-sessions";
import { createComposerComponentProvider } from "../../src/features/composer/component-provider";
import { brochurePack, brochureSite } from "../../src/test/brochure-site";
import { adminPageResponse } from "../../src/shared/admin-page-access";
import { parseAdminPages } from "../../src/shared/admin-pages";
import { fireEvent, render, screen, settleTasks, waitFor, within } from "../../src/test/render";
import { adminPages } from "./pages.mjs";
import { exampleService } from "./service.mjs";

const { document, window, history, location, Request, Response, Event } = globalThis;
vi.mock("../../src/app/studio/studio", () => ({ Studio: () => h("main", null, "Studio") }));
const shadow = () => document.querySelector(".cms-admin-page")?.shadowRoot;
const actor = { actorId: "author", projectId: "stationery", grants: ["stock.read", "stock.write", "reports.read"], locale: "en" };

function open(at, session = () => actor, inventory = () => import("./inventory.mjs")) {
  const service = exampleService(session);
  const load = vi.fn(inventory);
  const pages = parseAdminPages(adminPages).map(page => ({ ...page, load: page.id === "inventory" ? load : () => import("./reports.mjs") }));
  const send = vi.fn(async data => {
    const result = await adminPageResponse(pages, service, new Request("https://example.test/"), data);
    return Response.json(result.body, { status: result.status });
  });
  history.replaceState(null, "", at);
  const integration = {
    sessions: createWorkspaceSaveRegistry(), workspace: { id: "stationery" },
    initialization: { initialize: async () => ({ status: "ready" }) },
    componentProvider: createComposerComponentProvider(brochurePack),
    getCurrentSiteProject: async () => ({ status: "ready", project: brochureSite() }), subscribeChanges: () => () => {},
    account: { links: [{ label: "Team", href: "/team" }] },
  };
  render(h(App, { integration, adminPages: { pages, send } }));
  return { send, load };
}

afterEach(() => { vi.restoreAllMocks(); history.replaceState(null, "", "/"); });

describe("installed module contract", () => {
  it("opens list, detail and a second section under one header, preserving dirty input on cancel", async () => {
    const { load } = open("/content");
    await screen.findByText("Studio");
    expect(load).not.toHaveBeenCalled();
    const account = screen.getByRole("button", { name: "Account" });
    screen.getByRole("link", { name: "Inventory" }).click();
    await waitFor(() => expect(shadow()?.querySelector("section a")?.textContent).toBe("Pencils · 24"));
    shadow().querySelector("section a").click();
    await waitFor(() => expect(shadow()?.querySelector("input")?.value).toBe("24"));
    expect(location.pathname).toBe("/inventory/pencils");
    expect(screen.getByRole("link", { current: "page" })).toHaveTextContent("Inventory");
    expect(shadow().querySelector("section > div button")?.textContent).toBe("Save");
    const input = shadow().querySelector("input");
    fireEvent.input(input, { target: { value: "42" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    screen.getByRole("link", { name: "Reports" }).click();
    expect(confirm).toHaveBeenCalledOnce();
    expect(shadow().querySelector("input")).toBe(input);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    history.back();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(location.pathname).toBe("/inventory/pencils"));
    expect(input.value).toBe("42");
    confirm.mockReturnValue(true);
    screen.getByRole("link", { name: "Reports" }).click();
    await waitFor(() => expect(shadow()?.querySelector("h1")?.textContent).toBe("Reports for stationery"));
    expect(screen.getByRole("button", { name: "Account" })).toBe(account);
    expect(input.isConnected).toBe(false);
    history.back();
    await waitFor(() => expect(shadow()?.querySelector("input")?.value).toBe("24"));
    history.forward();
    await waitFor(() => expect(shadow()?.querySelector("h1")?.textContent).toBe("Reports for stationery"));
  });

  it("offers registered sections in command search and focuses the workspace on selection", async () => {
    open("/content");
    await screen.findByText("Studio");
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    const search = await screen.findByRole("searchbox");
    fireEvent.input(search, { target: { value: "Inventory" } });
    await settleTasks();
    const match = within(screen.getByRole("dialog")).getByRole("link");
    expect(match).toHaveTextContent("Inventory");
    expect(match.getAttribute("href")).toBe("/inventory");
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(shadow()?.querySelector("h1")?.textContent).toBe("Stock levels"));
    await waitFor(() => expect(document.activeElement.id).toBe("workspace-destination"));
  });

  it("returns focus to a host field when command search closes", async () => {
    open("/inventory");
    await waitFor(() => expect(shadow()?.querySelector("input")).toBeTruthy());
    const input = shadow().querySelector("input");
    input.focus();
    expect(shadow().activeElement).toBe(input);
    const restored = vi.spyOn(input, "focus");
    fireEvent.keyDown(input, { key: "k", ctrlKey: true, composed: true });
    await screen.findByRole("searchbox");
    screen.getByRole("button", { name: "Close" }).click();
    await settleTasks();
    expect(restored).toHaveBeenCalled();
    expect(shadow().activeElement).toBe(input);
  });

  it("denies a deep link before loading any module", async () => {
    const { load } = open("/inventory/pencils", () => ({ ...actor, grants: [] }));
    await screen.findByText("Access denied");
    expect(load).not.toHaveBeenCalled();
  });

  it("isolates an import failure and opens another section", async () => {
    open("/inventory", undefined, async () => { throw new Error("internal diagnostic"); });
    await screen.findByText("Inventory could not be opened");
    expect(document.body.textContent).not.toContain("internal diagnostic");
    screen.getByRole("link", { name: "Reports" }).click();
    await waitFor(() => expect(shadow()?.querySelector("h1")?.textContent).toBe("Reports for stationery"));
  });

  it("cleans up a late mount without allowing stale actions", async () => {
    let finish, previous;
    const cleanup = vi.fn();
    open("/inventory", undefined, async () => ({ mount(_root, context) {
      previous = context;
      return new Promise(resolve => { finish = () => resolve(cleanup); });
    } }));
    await waitFor(() => expect(previous).toBeDefined());
    screen.getByRole("link", { name: "Assets" }).click();
    await screen.findByText("Studio");
    finish();
    await settleTasks();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(previous.signal.aborted).toBe(true);
    expect(previous.navigate("/inventory")).toBe(false);
    await expect(previous.request("list")).rejects.toThrow();
  });

  it("rechecks grants, operation, project and actor on each call and reports a stale second save", async () => {
    let session = actor;
    const service = exampleService(() => session);
    const run = (operation, overrides = {}) => adminPageResponse(adminPages, service, new Request("https://example.test/"), {
      pageId: "inventory", operation, actorId: actor.actorId, projectId: actor.projectId,
      input: { id: "paper", count: 8, revision: 1 }, ...overrides,
    });
    expect(await run("update")).toMatchObject({ status: 200, body: { value: { revision: 2 } } });
    expect(await run("update")).toMatchObject({ body: { value: { conflict: true } } });
    expect((await run("loadModule")).status).toBe(403);
    expect((await run("list", { projectId: "other" })).status).toBe(403);
    expect((await run("list", { actorId: "other" })).status).toBe(403);
    session = { ...actor, grants: ["stock.read"] };
    expect((await run("update")).status).toBe(403);
    session = null;
    expect((await run("list")).status).toBe(403);
  });
});
