import { expect, type Locator } from "@playwright/test";

/** Measure real consumer rows, including terminal Add rows and ancestor spines. */
export async function expectOutlineConnectors(tree: Locator) {
  await expect(tree.locator(".cms-tree-hline").first()).toBeVisible();
  const defects = await tree.evaluate((root) => {
    const problems: string[] = [];
    const touch = matchMedia("(pointer: coarse)").matches;
    const half = touch ? 22 : 14;
    for (const category of root.querySelectorAll(".cms-tree-cat__row")) {
      if (category.querySelector(".cms-tree-vline, .cms-tree-hline, .cms-tree-spine")) problems.push("trunk leaked into a category");
    }
    for (const row of root.querySelectorAll(".cms-tree-group__header, .cms-tree-leaf-wrap, .cms-tree-add-wrap")) {
      const wrapper = row.matches(".cms-tree-group__header") ? row.parentElement! : row;
      const label = row.textContent?.trim().slice(0, 36);
      const check = (ok: boolean, description: string) => {
        if (!ok) problems.push(`${label}: ${description}`);
      };
      const line = (selector: string, owner = row) => {
        const element = owner.querySelector(":scope > " + selector);
        if (!element) throw new Error(`Missing ${selector} at ${label}`);
        const style = getComputedStyle(element);
        const horizontal = selector === ".cms-tree-hline";
        check((horizontal ? style.borderBlockStartStyle : style.borderInlineStartStyle) === "dashed", selector);
        check(style.visibility === "visible" && Number(style.opacity) > 0 && style.pointerEvents === "none", "visible decoration");
        check((horizontal ? style.borderBlockStartColor : style.borderInlineStartColor) !== "rgba(0, 0, 0, 0)", "line color");
        return element.getBoundingClientRect();
      };
      const vertical = line(".cms-tree-vline");
      const branch = line(".cms-tree-hline");
      const bounds = row.getBoundingClientRect();
      let depth = 0;
      for (let parent = row.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (parent.matches(".cms-tree-children")) depth++;
      }
      const item = row.querySelector(':scope > [role="treeitem"]');
      if (item) check(Number(item.getAttribute("aria-level")) === depth + 1, "announced depth");
      const previous = wrapper.previousElementSibling;
      if (previous?.matches(".cms-tree-insert")) {
        const hit = previous.querySelector(".cms-tree-insert__hit")!.getBoundingClientRect();
        check(previous.getBoundingClientRect().height === (touch ? 44 : 0), "insertion height");
        check(hit.left >= branch.right || depth === 0, "insertion covers connector");
      }
      check(vertical.left === bounds.left + depth * 16 + 7 && vertical.width === 1, "indent");
      check(branch.left === vertical.left && branch.width === 10 && branch.height === 1, "branch");
      check(branch.top === bounds.top + half, "midpoint");
      const reserved = previous?.matches(".cms-tree-insert") ? previous.getBoundingClientRect().height : 0;
      check(vertical.top === bounds.top - reserved, "trunk through insertion gap");
      const last = wrapper.nextElementSibling === null;
      if (row.matches(".cms-tree-add-wrap")) check(last, "Add must terminate its own branch");
      check(vertical.bottom === (last ? branch.top : bounds.bottom), "terminal elbow");
      if (wrapper !== row) {
        if (last) check(!wrapper.querySelector(":scope > .cms-tree-spine"), "trailing spine");
        else {
          const spine = line(".cms-tree-spine", wrapper);
          check(spine.left === vertical.left && spine.top === bounds.top && spine.bottom === wrapper.getBoundingClientRect().bottom, "ancestor spine");
        }
      }
      for (const label of row.querySelectorAll(".cms-tree-title, .cms-tree-rename, .cms-tree-add__btn, .cms-tree-toggle")) {
        check(label.getBoundingClientRect().left >= branch.right, "connector covered");
      }
    }
    const html = document.documentElement;
    const original = html.getAttribute("data-theme");
    try {
      for (const theme of ["light", "dark"]) {
        html.setAttribute("data-theme", theme);
        const token = getComputedStyle(root).getPropertyValue("--color-border-strong");
        const probe = document.createElement("span");
        probe.style.color = token;
        root.appendChild(probe);
        const expected = getComputedStyle(probe).color;
        probe.remove();
        for (const line of root.querySelectorAll(".cms-tree-vline, .cms-tree-hline, .cms-tree-spine")) {
          const style = getComputedStyle(line);
          const color = line.matches(".cms-tree-hline") ? style.borderBlockStartColor : style.borderInlineStartColor;
          if (!token || color !== expected || color === "rgba(0, 0, 0, 0)") problems.push(theme + " connector color " + color);
        }
      }
    } finally {
      if (original === null) html.removeAttribute("data-theme");
      else html.setAttribute("data-theme", original);
    }
    return problems;
  });
  expect(defects).toEqual([]);
}
