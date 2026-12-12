import { render, screen, settle } from "../../../../test/render";
import { describe, expect, it, vi } from "vitest";
import { fixtureComponentManifest, fixtureComponentProvider, createFixtureSampleDocument } from "../../test-support/fixture-pack";
import ComposerPreviewApp from "../preview-app";
import { renderMessage } from "../protocol";

const origin = window.location.origin;
const session = { mode: "edit" as const, theme: "light" as const, selectedId: "sample-section" };

function parentMessage(parent: object, data: unknown): Event {
  const message = new Event("message");
  Object.defineProperties(message, {
    data: { configurable: true, value: data },
    origin: { configurable: true, value: origin },
    source: { configurable: true, value: parent },
  });
  return message;
}

function snapshot(recordId: string) {
  const document = createFixtureSampleDocument();
  document.id = recordId;
  return { document, localRecordId: recordId };
}

describe("Composer preview focus preservation", () => {
  it("restores a focused canvas token after an accepted snapshot remounts the node", async () => {
    const parent = { postMessage: vi.fn() };
    const parentWindow = vi.spyOn(window, "parent", "get").mockReturnValue(parent as never);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const view = render(<ComposerPreviewApp provider={fixtureComponentProvider} />);

    try {
      await settle();
      window.dispatchEvent(parentMessage(parent, renderMessage(
        { packId: fixtureComponentManifest.packId, packVersion: fixtureComponentManifest.packVersion },
        1,
        snapshot("sample"),
        session,
      )));
      await settle();
      const firstMenu = screen.getByRole("button", { name: "Open menu for Section" });
      firstMenu.focus();
      expect(firstMenu).toHaveAttribute("data-zc-focus-token", "node-menu:sample-section");
      expect(firstMenu).toHaveFocus();

      await settle();
      window.dispatchEvent(parentMessage(parent, renderMessage(
        { packId: fixtureComponentManifest.packId, packVersion: fixtureComponentManifest.packVersion },
        2,
        snapshot("sample-revalidated"),
        session,
      )));
      await settle();

      const remountedMenu = screen.getByRole("button", { name: "Open menu for Section" });
      expect(remountedMenu).not.toBe(firstMenu);
      expect(remountedMenu).toHaveFocus();
      expect(hasFocus).toHaveBeenCalled();
    } finally {
      view.unmount();
      hasFocus.mockRestore();
      parentWindow.mockRestore();
    }
  });

  it("does not pull focus back from host UI after an accepted snapshot", async () => {
    const parent = { postMessage: vi.fn() };
    const parentWindow = vi.spyOn(window, "parent", "get").mockReturnValue(parent as never);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const view = render(<ComposerPreviewApp provider={fixtureComponentProvider} />);

    try {
      await settle();
      window.dispatchEvent(parentMessage(parent, renderMessage(
        { packId: fixtureComponentManifest.packId, packVersion: fixtureComponentManifest.packVersion },
        1,
        snapshot("sample"),
        session,
      )));
      await settle();
      screen.getByRole("button", { name: "Open menu for Section" }).focus();
      hasFocus.mockReturnValue(false);

      await settle();
      window.dispatchEvent(parentMessage(parent, renderMessage(
        { packId: fixtureComponentManifest.packId, packVersion: fixtureComponentManifest.packVersion },
        2,
        snapshot("sample-revalidated"),
        session,
      )));
      await settle();

      expect(screen.getByRole("button", { name: "Open menu for Section" })).not.toHaveFocus();
    } finally {
      view.unmount();
      hasFocus.mockRestore();
      parentWindow.mockRestore();
    }
  });
});

it("mounts a staged visitor page inert at its selected path and restores the isolated frame URL", async () => {
  const parent = { postMessage: vi.fn() };
  const parentWindow = vi.spyOn(window, "parent", "get").mockReturnValue(parent as never);
  const replace = vi.spyOn(history, "replaceState");
  const previous = location.href;
  const view = render(<ComposerPreviewApp provider={fixtureComponentProvider} />);
  try {
    await settle();
    const visitor = { pathname: "/products/field-pen", providerId: "files", routeRecordId: "variant" };
    window.dispatchEvent(parentMessage(parent, renderMessage(
      { packId: fixtureComponentManifest.packId, packVersion: fixtureComponentManifest.packVersion },
      1, { ...snapshot("sample"), visitor }, { mode: "preview", selectedId: null, theme: "light" },
    )));
    await settle();
    expect(view.container.querySelector("main[inert]")).toBeTruthy();
    expect(replace.mock.calls.map(args => args[2])).toEqual(["/site/products/field-pen", previous]);
    expect(location.href).toBe(previous);
  } finally {
    view.unmount();
    replace.mockRestore();
    parentWindow.mockRestore();
  }
});
