import "./cleanup";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signal } from "@takazudo/zfb/zudo-react";
import { render, screen } from "../../../test/render";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Button } from "../button";
import { CountBadge } from "../badge";
import { Field } from "../field";
import { Checkbox, Input, Select, Switch, Textarea } from "../form-controls";
import { SegmentedControl } from "../segmented-control";

const UI_DIRECTORY = resolve("src/components/ui");
const uiCss = readFileSync(resolve(UI_DIRECTORY, "ui.css"), "utf8");
const appTokens = readFileSync(resolve("src/styles/app-tokens.css"), "utf8");

/** Comments legitimately mention issue numbers and colour names; rules do not. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

function themeBlock(attribute: "light" | "dark"): string {
  const start = appTokens.indexOf(`:root[data-theme="${attribute}"] {`);
  expect(start).toBeGreaterThan(-1);
  return appTokens.slice(start, appTokens.indexOf("\n}", start));
}

function rootBlock(): string {
  return appTokens.slice(0, appTokens.indexOf("\n}"));
}

/** One render of every control, so both themes exercise the same markup. */
function Gallery() {
  return (
    <section aria-label="Gallery">
      <Button>Default</Button>
      <Button variant="primary">Primary</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="danger">Danger</Button>
      <Button busy>Saving</Button>
      <CountBadge count={6} />
      <SegmentedControl label="View" options={[{ value: "grid", ariaLabel: "Grid", icon: "grip" }, { value: "list", label: "List" }]} value="grid" onChange={vi.fn()} />
      <Field label="Title" required kind="Text" help="Shown in lists.">
        {(field) => <Input field={field} />}
      </Field>
      <Field label="Kind" error="Pick a kind.">
        {(field) => (
          <Select field={field} modelValue={signal("page")} on:change={vi.fn()}>
            <option value="page">Page</option>
          </Select>
        )}
      </Field>
      <Field label="Body">
        {(field) => <Textarea field={field} />}
      </Field>
      <Switch checked onCheckedChange={vi.fn()} label="Auto slug" />
      <Checkbox checked={false} onCheckedChange={vi.fn()} label="Include drafts" />
    </section>
  );
}

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
});

describe("both themes", () => {
  it("renders the same markup under light and dark, so colour comes only from tokens", () => {
    document.documentElement.setAttribute("data-theme", "light");
    const light = render(<Gallery />);
    // Generated control ids are document-unique, so each render receives new ones.
    const markup = (container: Element) => container.innerHTML.replace(/cms-id-\d+/g, "cms-id");
    const lightMarkup = markup(light.container);
    expect(screen.getByRole("region", { name: "Gallery" })).toBeInTheDocument();
    light.unmount();

    document.documentElement.setAttribute("data-theme", "dark");
    const dark = render(<Gallery />);
    expect(screen.getByRole("region", { name: "Gallery" })).toBeInTheDocument();
    expect(markup(dark.container)).toBe(lightMarkup);
  });

  it("declares every themed token in both theme blocks", () => {
    const themed = [
      "--color-rail",
      "--color-stage",
      "--color-surface-3",
      "--color-selected",
      "--color-draft",
      "--color-faint",
      "--color-accent-soft",
      "--color-success",
      "--color-warning",
      "--color-danger",
      "--color-danger-soft",
      "--shadow-pop",
      "--shadow-modal",
    ];
    for (const token of themed) {
      expect(themeBlock("light")).toContain(`${token}:`);
      expect(themeBlock("dark")).toContain(`${token}:`);
    }
  });
});

describe("chrome geometry tokens", () => {
  it("declares the control and radius sizes", () => {
    const root = rootBlock();
    const expected: readonly [string, string][] = [
      ["--control-h", "36px"],
      ["--radius", "6px"],
      ["--radius-sm", "4px"],
    ];
    for (const [token, value] of expected) expect(root).toContain(`${token}: ${value};`);
  });
});

describe("ui.css", () => {
  it("carries no colour literal — every colour is a token", () => {
    const rules = stripComments(uiCss);
    expect(rules).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(rules).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\(/);
  });

  it("reads only custom properties the app declares", () => {
    const declared = new Set(appTokens.match(/--[a-z0-9-]+(?=\s*:)/g) ?? []);
    const used = new Set(
      [...stripComments(uiCss).matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]),
    );
    expect([...used].filter((token) => !declared.has(token))).toEqual([]);
  });

  it("grows every target to 44px on a coarse pointer", () => {
    const start = uiCss.indexOf("@media (pointer: coarse)");
    expect(start).toBeGreaterThan(-1);
    const block = uiCss.slice(start, uiCss.indexOf("\n}", start));
    expect(block).toContain("44px");
    for (const selector of [".cms-btn", ".cms-seg__option", ".cms-input", ".cms-select", ".cms-switch", ".cms-check"]) {
      expect(block).toContain(selector);
    }
    expect(block).toContain(".cms-check__box");
  });

  it("draws checkbox states from tokens and remains visible in forced colours", () => {
    expect(uiCss).toMatch(/\.cms-check__box\s*\{[^}]*pointer-events: none;/s);
    expect(uiCss).toContain(".cms-check__input:checked + .cms-check__box");
    expect(uiCss).toContain(".cms-check__input:indeterminate + .cms-check__box");
    expect(uiCss).toContain(".cms-check__input:focus-visible + .cms-check__box");
    expect(uiCss).toContain("@media (forced-colors: active)");
    expect(uiCss).toContain("background: var(--color-surface)");
    expect(uiCss).toContain("background: var(--color-accent)");
  });
});

describe("components", () => {
  it("carry no colour literal of their own", () => {
    const sources = readdirSync(UI_DIRECTORY).filter((name) => name.endsWith(".tsx") || name.endsWith(".ts"));
    expect(sources.length).toBeGreaterThan(0);
    for (const name of sources) {
      const source = stripComments(readFileSync(resolve(UI_DIRECTORY, name), "utf8"));
      expect(source, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(source, name).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\(/);
    }
  });
});
