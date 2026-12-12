import { expect, it } from "vitest";
import { authoringMode, createModeHistory } from "../authoring-mode";

it("keeps both qualified destinations through review and ignores transient creation", () => {
  const history = createModeHistory();
  const page = "/composer?native=1&sitemapProvider=files&sitemap=site&page=home&visitor=%2F";
  const field = "/content?provider=files&model=products&entry=lamp&field=price";
  for (const href of [page, field, "/review", "/", "/composer?new=1", "/content?model=bad"]) history.visit(href);
  expect(history.destination("canvas")).toBe(page);
  expect(history.destination("library")).toBe(field);
  expect(authoringMode("/composer?provider=files&composition=home")).toBe("library");
  expect(authoringMode("/composer?assistant=1")).toBe("canvas");
  expect(createModeHistory().destination("canvas")).toBe("/composer?native=1");
  expect(createModeHistory().destination("library")).toBe("/content");
});
