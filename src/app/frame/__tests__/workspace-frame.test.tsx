import { getScope, signal, type Child } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, settle } from "../../../test/render";
import { initializeHostedEditorLocale } from "../../editor-locale";
import { SearchField } from "../../studio/rail";
import { createFrameState, type FrameState } from "../frame-state";
import { WorkspaceFrame } from "../workspace-frame";

afterEach(() => { vi.unstubAllGlobals(); });

it("keeps the hosted frame language separate from a second frame using the default", () => {
  const labels = initializeHostedEditorLocale(document.implementation.createHTMLDocument().documentElement, "ja");
  function Host(): Child {
    const hosted = createFrameState(getScope(), labels);
    const local = createFrameState(getScope());
    return <p>{hosted.labels.retry} / {local.labels.retry}</p>;
  }
  expect(render(<Host />).container).toHaveTextContent("再試行 / Try again");
});

/** The rail over the page of a narrow window, with a search in it. */
async function openDrawer(typed: string) {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const query = signal(typed);
  let frame: FrameState | undefined;
  function Host(): Child {
    frame = createFrameState(getScope());
    return <WorkspaceFrame frame={frame} project="Site" rail={<SearchField value={query} label="Filter pages" placeholder="Filter pages" clearLabel="Clear" />}>Page</WorkspaceFrame>;
  }
  render(<Host />);
  frame!.openRail();
  await settle();
  return { frame: frame!, query, escape: async (init: KeyboardEventInit = {}) => { fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape", ...init }); await settle(); } };
}

describe("Escape in the rail over a narrow window", () => {
  it("empties the search first and then puts the rail away", async () => {
    const { frame, query, escape } = await openDrawer("Drawing");
    await escape();
    expect([query.value, frame.drawer.value]).toEqual(["", true]);
    await escape();
    expect(frame.drawer.value).toBe(false);
  });

  it("belongs to the input method while Japanese text is converted", async () => {
    const { frame, query, escape } = await openDrawer("素描");
    // Safari reports the last key of a conversion only by its code.
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      await escape(init);
      expect([query.value, frame.drawer.value]).toEqual(["素描", true]);
      query.value = "";
      await settle();
      await escape(init);
      expect(frame.drawer.value).toBe(true);
      query.value = "素描";
      await settle();
    }
  });
});
