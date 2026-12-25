import { h, signal } from "@takazudo/zfb/zudo-react";
import { describe, expect, it } from "vitest";
import { render, settle } from "../../../test/render";
import { LineIcon, type LineIconName } from "../line-icon";

describe("LineIcon", () => {
  it("draws one decorative svg in the text's own colour", () => {
    const { container } = render(h(LineIcon, { name: "plus", size: 12, class: "cms-mine" }));
    const svg = container.querySelector("svg")!;
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("stroke", "currentColor");
    expect(svg).toHaveAttribute("width", "12");
    expect(svg).toHaveAttribute("height", "12");
    expect(svg).toHaveClass("cms-mine");
    expect(svg.innerHTML).not.toMatch(/(?:fill|stroke)="/);
  });

  it("changes its shape with the name it follows", async () => {
    const name = signal<LineIconName>("folder");
    const { container } = render(h(LineIcon, { name }));
    const closed = container.querySelector("svg")!.innerHTML;
    name.value = "folder-open";
    await settle();
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(container.querySelector("svg")!.innerHTML).not.toBe(closed);
  });
});
