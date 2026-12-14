import { signal } from "@takazudo/zfb/zudo-react";
import { cleanup, fireEvent, render, screen, settle } from "../../../test/render";
import { afterEach, expect, it, vi } from "vitest";
import type { ContentAuthoringState } from "../controller";
import { PersonalModelList } from "../personal-model-list";

afterEach(() => { cleanup(); localStorage.clear(); });

it("moves filtered lists without changing singles, restores focus and persists only in this project", async () => {
  const state = signal({ providerId: "local", models: ["News", "Home", "Stories"].map((name, i) =>
    ({ name, id: name, kind: i === 1 ? "single" : "collection" })) } as unknown as ContentAuthoringState);
  const open = vi.fn();
  const mount = (project: string) => render(<PersonalModelList state={state} project={project} open={open} />);
  const names = () => Array.from(document.querySelectorAll("[data-model]"), node => node.getAttribute("data-model"));
  mount("one");
  fireEvent.click(screen.getByText("Lists"));
  await settle();
  expect(names()).toEqual(["News", "Stories"]);
  const grip = screen.getByLabelText("Move Stories");
  grip.focus();
  fireEvent.keyDown(grip, { key: "ArrowUp", altKey: true });
  await settle();
  expect(names()).toEqual(["Stories", "News"]);
  expect(document.activeElement).toBe(grip);
  cleanup();
  mount("one");
  expect(names()).toEqual(["Stories", "Home", "News"]);
  fireEvent.click(screen.getByText("Home"));
  expect(open).toHaveBeenCalledWith("Home");
  fireEvent.change(screen.getByLabelText("Position of News"), { target: { value: "0" } });
  await settle();
  expect(names()).toEqual(["News", "Stories", "Home"]);
  fireEvent.click(screen.getByText("Reset order"));
  await settle();
  expect(names()).toEqual(["News", "Home", "Stories"]);
  cleanup();
  mount("two");
  expect(names()).toEqual(["News", "Home", "Stories"]);
});
