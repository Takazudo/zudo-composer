import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h } from "@takazudo/zfb/zudo-react";
import type { AppProps } from "../../App";
import { fireEvent, screen } from "../../test/render";

describe("opening the editor", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { root.remove(); vi.doUnmock("../../App"); vi.doUnmock("../opening"); vi.resetModules(); });

  async function opener(App: () => unknown = () => h("p", null, "The editor")) {
    vi.resetModules();
    vi.doMock("../../App", () => ({ App }));
    return (await import("../open-editor")).openEditor;
  }

  it("says that the project is opening until the editor stands", async () => {
    const openEditor = await opener();
    let prepared: (props: AppProps) => void = () => undefined;
    const opened = openEditor(root, () => new Promise((resolve) => { prepared = resolve; }));
    expect(await screen.findByRole("status")).toHaveTextContent("Opening the project…");
    expect(screen.queryByText("The editor")).toBeNull();
    prepared({});
    await opened;
    expect(root).toHaveTextContent(/^The editor$/);
    expect(root.childElementCount).toBe(1);
  });

  it("says why it cannot open and offers to try again", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const openEditor = await opener();
    await expect(openEditor(root, async () => { throw new Error("You are signed out."); })).rejects.toThrow("You are signed out.");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("The editor could not be opened");
    expect(screen.getByRole("alert")).toHaveTextContent("You are signed out.");
    expect(screen.queryByText("Opening the project…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("names no file when a part of it does not arrive, and says it in plain text when the message itself is missing", async () => {
    const { openEditor, loadPart } = await opener().then(() => import("../open-editor"));
    const missing = () => loadPart(Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/bootstrap-1.js")));
    await expect(openEditor(root, missing)).rejects.toThrow(/^Part of the editor did not load\./);
    expect(screen.getByRole("alert")).toHaveTextContent("Part of the editor did not load. Check your connection, then try again.");

    root.replaceChildren();
    vi.resetModules();
    vi.doMock("../opening", () => { throw new Error("offline"); });
    const again = await import("../open-editor");
    await expect(again.openEditor(root, async () => ({}))).rejects.toThrow(/^Part of the editor did not load\./);
    expect(root).toHaveTextContent(/^Part of the editor did not load\. Check your connection, then try again\.$/);
  });

  it("does not leave an empty page when the editor fails while it starts", async () => {
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const openEditor = await opener(() => { throw new Error("broken"); });
    await expect(openEditor(root, async () => ({}))).rejects.toThrow();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("The editor could not be opened");
    reported.mockRestore();
  });
});
