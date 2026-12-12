import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, settleTasks, waitFor } from "../../../test/render";
import type { AppServices } from "../../../app/services";
import { createFixtureSampleDocument, fixtureComponentProvider } from "../../composer/test-support/fixture-pack";
import type { NativePageFrameProps } from "../page-frame";
import { NativePageRoute } from "../page-route";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../session", () => ({ nativeEditingAvailable: true, nativeEditRequest: mocks.request }));
vi.mock("../page-frame", () => ({
  NativePageFrame: (props: NativePageFrameProps) => <button type="button" data-selected={props.selectedId} on:click={() => props.onSelect("sample-text", 1)}>Frame text</button>,
}));
afterEach(() => { sessionStorage.clear(); vi.clearAllMocks(); });

it("synchronizes supported native targets both ways without offering structural writes", async () => {
  const page = { id: "home", title: "Home", source: { kind: "composition", ref: { providerId: "files", recordId: "sample" } }, children: [] };
  const sitemap = { id: "main", document: { name: "Site", root: [page] } };
  const services = { workspace: { integration: {
    workspace: { id: "one" }, componentProvider: fixtureComponentProvider,
    getCurrentSiteProject: async () => ({ status: "ready", project: { providers: { sitemaps: [{ id: "sitemap-filesystem", records: [sitemap] }] } } }),
  } } } as unknown as AppServices;
  mocks.request.mockResolvedValue({
    record: { id: "sample", document: createFixtureSampleDocument() },
    identity: { workspaceId: "one", providerId: "files", recordId: "sample", sitemapId: "main", pageId: "home" },
    targets: [{ nodeId: "sample-text" }, { nodeId: "sample-button" }], allTargets: [{ nodeId: "sample-section", reason: "No supported native editing declaration." }], writeBlockers: [],
  });
  const view = render(<NativePageRoute services={services} />);
  const frame = await view.findByRole("button", { name: "Frame text" });
  fireEvent.click(frame);
  await settleTasks();
  expect(view.getByRole("treeitem", { name: /Text/, selected: true })).toHaveAttribute("aria-selected", "true");
  expect(view.queryByRole("button", { name: /Add component/ })).toBeNull();
  fireEvent.click(view.getByRole("treeitem", { name: /^Button/ }));
  await waitFor(() => expect(frame).toHaveAttribute("data-selected", "sample-button"));
  expect(view.getByLabelText("Selected target").textContent).toContain("files/sample · sample-button");
  fireEvent.click(view.getByRole("treeitem", { name: /^Section/ }));
  await waitFor(() => expect(frame).toHaveAttribute("data-selected", "sample-section"));
  expect(view.getByRole("alert")).toHaveTextContent("No supported native editing declaration.");
  expect(view.queryByRole("button", { name: "Review insertion" })).toBeNull();
  expect(view.getByText(/properties are read-only/)).toBeInTheDocument();
  expect(mocks.request.mock.calls.map(([operation]) => operation)).toEqual(["inspect"]);
});
