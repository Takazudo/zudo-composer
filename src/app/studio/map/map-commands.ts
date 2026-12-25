import type { Scope } from "@takazudo/zfb/zudo-react";
import { registerCommands } from "../../command-registry";
import type { StudioState } from "../studio-state";

/** The map's actions in the editor's search, from wherever the author is. */
export function bindMapCommands(scope: Scope, studio: StudioState): void {
  const { map, page, dialog } = studio;
  const shown = () => studio.mode.value === "sitemap" && studio.view.value === "map" && studio.entryKey.value === null;
  const open = () => { if (page.value && !shown()) studio.openPage(page.value.pathname, { view: "map" }); };
  scope.onActivate(() => registerCommands([
    { id: "sitemap.toggle-view", group: "Sitemap", label: "Switch between map and page view", keywords: ["tree", "visual"],
      run: () => { if (shown()) studio.setView("content"); else open(); } },
    { id: "sitemap.fit", group: "Sitemap", label: "Fit map to view", keywords: ["zoom"], run: () => { open(); map.fit(); } },
    { id: "sitemap.show-selected", group: "Sitemap", label: "Show open page on map", keywords: ["selected", "reveal", "center", "scroll"], run: () => {
      open();
      const node = map.current.value === null ? undefined : map.layout.value.node(map.current.value);
      if (node) map.centre({ x: node.x + node.width / 2, y: node.y + node.height / 2 });
    } },
    { id: "sitemap.open-changes", group: "Sitemap", label: "Open requested changes", keywords: ["requests", "drafts", "agent"], run: () => { dialog.value = { kind: "requests" }; } },
    { id: "sitemap.copy-changes", group: "Sitemap", label: "Copy requested changes", keywords: ["requests", "export", "json", "agent"],
      disabledReason: () => (map.notes.requests.value.length ? null : "Request a change first."), run: () => { dialog.value = { kind: "requests", copy: true }; } },
  ]));
}
