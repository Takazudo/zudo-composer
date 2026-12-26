import { beforeEach, describe, expect, it } from "vitest";
import { createComposerComponentProvider } from "../../../../features/composer/component-provider";
import type { ValueControlContext } from "../../../../features/content/value-control";
import { brochurePack, brochurePresentation, brochureSite } from "../../../../test/brochure-site";
import { openStudio, type OpenStudio } from "../../../../test/open-studio";
import { fireEvent, screen, settle, within } from "../../../../test/render";
import { ruleHref } from "../../studio-route";
import { RuleList, RuleView } from "../rule-view";

const pack = createComposerComponentProvider(brochurePack);
const context: ValueControlContext = { services: { references: () => [], assetAssets: async () => [] }, notify: () => undefined };
let open: OpenStudio;
beforeEach(async () => {
  open = await openStudio(brochureSite(), {
    pack, components: brochurePresentation,
    children: (studio) => <><nav><RuleList studio={studio} /></nav><main><RuleView studio={studio} context={context} /></main></>,
  });
});
const opened = () => open.studio.rule.value?.record.id;

describe("the Content rules screen", () => {
  it("opens with a rule that fills the current page, and turns the preview to what a rule fills", async () => {
    const { studio, visit, address } = open;
    studio.openPage("/courses/oil-painting");
    await settle();
    await visit("/mapping");
    expect(opened()).toBe("course-page-rule");
    expect(address()).toBe(ruleHref(studio.rule.value!.key));
    expect(studio.page.value?.pathname).toBe("/courses/oil-painting");
    studio.openRule(studio.rules.value.find((rule) => rule.record.id === "open-courses")!.key);
    await settle();
    expect(studio.page.value?.pathname).toBe("/");
    expect(studio.spot.value).toMatchObject({ pathname: "/", nodeId: expect.any(String) });
  });

  it("says what a rule takes and where it shows, and lists its Entries", async () => {
    await open.visit(`/mapping?provider=${open.studio.rules.value[0]!.key.split("/")[0]}&mapping=open-courses`);
    const main = screen.getByRole("main");
    expect(main.textContent).toMatch(/Published entries.*Open for booking is “on”.*Order, ascending/s);
    const rows = [...main.querySelectorAll("[data-entry]")].map((row) => row.textContent);
    expect(rows).toEqual([expect.stringContaining("Figure drawing"), expect.stringContaining("Oil painting")]);
    fireEvent.click(screen.getByRole("button", { name: /Our courses/ }));
    await settle();
    expect(open.studio.spot.value).toMatchObject({ pathname: "/" });
  });

  it("tries a change without saving it", async () => {
    await open.visit(`/mapping?provider=${open.studio.rules.value[0]!.key.split("/")[0]}&mapping=open-courses`);
    const trial = within(screen.getByRole("region", { name: "Try a change" }));
    const listed = (name: string) => within(trial.getByRole("region", { name })).queryAllByRole("listitem").map((row) => row.textContent);
    expect(trial.getByText("“Printmaking” would join the list.")).toBeTruthy();
    expect(listed("Now")).toEqual(["Figure drawing", "Oil painting"]);
    expect(listed("Then")).toEqual(["Figure drawing", "Oil painting", "PrintmakingJoins"]);
    // Another Entry starts from what it says now.
    fireEvent.change(trial.getByRole("combobox", { name: "Entry" }), { target: { value: "course-1" } });
    await settle();
    expect(trial.getByText("Nothing would change.")).toBeTruthy();
    fireEvent.change(trial.getByRole("combobox", { name: /Value/ }), { target: { value: "false" } });
    await settle();
    expect(listed("Now")).toEqual(["Figure drawingDrops out", "Oil painting"]);
    expect(open.studio.site.drafts.drafts.value.size).toBe(0);
  });

  it("filters the rules by name and by the type they show", async () => {
    await open.visit("/mapping");
    const names = () => [...screen.getByRole("navigation").querySelectorAll("a")].map((row) => row.querySelector("span")?.textContent);
    expect(names()).toEqual(["Home copy rule", "Open courses", "Course page rule"]);
    open.studio.railFilter.value = "open";
    await settle();
    expect(names()).toEqual(["Open courses"]);
    open.studio.railFilter.value = "course";
    await settle();
    expect(names()).toEqual(["Open courses", "Course page rule"]);
    open.studio.railFilter.value = "nothing like it";
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    await settle();
    expect(names()).toHaveLength(3);
  });
});
