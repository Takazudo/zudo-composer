import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "../../../test/render";
vi.mock("virtual:composer-file-provider-config", () => ({ fileProviderConfig: { nativeEditing: { hostDocument: true } } }));
import { hostDocumentPreviewConfigured, hostPreviewBoundary } from "../host-preview-policy";
import { HostPreviewBoundary } from "../host-preview-unavailable";
import { Rail } from "../../../app/rail";
it("detects trusted host configuration on legacy visitor paths without an authoring-route whitelist", () => {
  expect(hostDocumentPreviewConfigured).toBe(true);
  for (const path of ["/site", "/site/", "/site/notes/example"]) expect(hostPreviewBoundary(path, true)).toBe("activated");
  for (const path of ["/website-preview", "/website-preview/", "/website-preview/lessons"]) expect(hostPreviewBoundary(path, true)).toBe("working");
  for (const path of ["/composer", "/sitemap", "/site-other", "/website-previewing"]) expect(hostPreviewBoundary(path, true)).toBeNull();
  for (const path of ["/site", "/website-preview", "/site/about"]) expect(hostPreviewBoundary(path, false)).toBeNull();
});
it("uses the saved host page destination while preserving the rail's flush head start", () => {
  const flush = vi.fn();
  render(<Rail path="/" collapsed={false} onToggleCollapsed={vi.fn()} onBeforeNewTab={flush} />);
  const link = screen.getByRole("link", { name: "Saved host page preview" });
  expect(link.getAttribute("href")).toBe("/composer?native=1");
  expect(link.getAttribute("target")).toBe("_blank");
  fireEvent.pointerDown(link); fireEvent.keyDown(link, { key: "Enter" });
  expect(flush).toHaveBeenCalledTimes(2);
  expect(flush).toHaveBeenLastCalledWith(expect.objectContaining({ id: "site", href: "/composer?native=1" }));
});
it("does not offer current workspace as the activated-release boundary's output", () => {
  const view = render(<HostPreviewBoundary kind="activated" />);
  expect(screen.getByRole("heading").textContent).toBe("Activated release preview unavailable");
  expect(view.container.querySelector("a")).toBeNull();
  view.unmount(); render(<HostPreviewBoundary kind="working" />);
  expect(screen.getByRole("link", { name: "Open saved host page preview" }).getAttribute("href")).toBe("/composer?native=1");
});
