// Run against a disposable editor with exampleService and the two public page modules.
// Each run expects a fresh server, authenticated with stock.read, stock.write and reports.read.
import assert from "node:assert/strict";

export async function checkAdminPages(page, origin, capture = async () => {}) {
  const heading = name => page.getByRole("heading", { name, exact: true }).waitFor();
  const link = name => page.getByRole("link", { name, exact: true });
  const button = (target, name) => target.getByRole("button", { name, exact: true });
  const quantity = target => target.getByLabel("Quantity", { exact: true });
  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto(origin + "/inventory");
  await heading("Stock levels");
  await capture("list");
  const filter = page.getByLabel("Filter items");
  await filter.fill("absent");
  await page.getByText("No items found.").waitFor();
  await capture("empty");
  await filter.fill("");
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox").waitFor({ state: "detached" });
  assert.equal(await filter.evaluate(input => input.getRootNode().activeElement === input), true);

  await link("Pencils · 24").click();
  await heading("Pencils");
  await page.reload();
  await heading("Pencils");
  await page.goBack();
  await heading("Stock levels");
  await page.goForward();
  await heading("Pencils");
  const other = await page.context().newPage();
  try {
    await other.goto(origin + "/inventory/pencils");
    await quantity(other).fill("25");
    await quantity(page).fill("31");
    page.once("dialog", dialog => dialog.dismiss());
    await link("Reports").click();
    assert.equal(await quantity(page).inputValue(), "31");
    page.once("dialog", dialog => dialog.dismiss());
    await page.goBack();
    await page.waitForURL(origin + "/inventory/pencils");
    assert.equal(await quantity(page).inputValue(), "31");
    await capture("dirty");
    await button(page, "Save").click();
    await capture("dialog");
    await button(page, "Confirm").click();
    await page.getByText("Saved.", { exact: true }).waitFor();
    await button(other, "Save").click();
    await button(other, "Confirm").click();
    await other.getByText(/Quantity changed elsewhere/).waitFor();
    assert.equal(await quantity(other).inputValue(), "25");
    await capture("conflict", other);
  } finally { await other.close(); }

  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox").fill("Reports");
  await page.getByRole("dialog").getByRole("link", { name: /Reports/ }).click();
  await heading("Reports for stationery");
  await page.goBack();
  await heading("Pencils");
  assert.equal(await quantity(page).inputValue(), "31");
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(() => new Promise(done => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done))));
    const bar = await page.getByRole("banner").boundingBox();
    const area = await page.getByRole("main").boundingBox();
    assert.deepEqual(area, { x: 0, y: bar.height, width, height: 850 - bar.height });
    await capture(String(width));
  }
  const menu = button(page, "Sections, Inventory");
  await menu.press("ArrowDown");
  await page.getByRole("menuitem", { name: "Reports" }).waitFor();
  await capture("menu");
  await page.keyboard.press("Escape");
  assert.equal(await menu.evaluate(element => element === element.ownerDocument.activeElement), true);
  await menu.click();
  await page.getByRole("menuitem", { name: "Reports" }).click();
  await heading("Reports for stationery");
}
