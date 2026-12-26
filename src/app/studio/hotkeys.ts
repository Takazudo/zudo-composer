import type { Scope } from "@takazudo/zfb/zudo-react";
import { composing } from "../../components/composing";
import { layerOpen } from "../../components/overlay";
import type { AssetsState } from "./assets/assets-state";
import type { StudioState } from "./studio-state";

/** One step back towards the plain page view. False when there is nothing left to close. */
function stepBack(studio: StudioState, assets: AssetsState | null): boolean {
  const { frame } = studio;
  if (frame.drawer.value) frame.closeRail();
  else if (assets?.open.value) return assets.stepBack();
  else if (studio.entryKey.value !== null) studio.closeEntry();
  else if (frame.full.value) studio.setFull(false);
  else if (studio.metaPreview.value) studio.metaPreview.value = false;
  else if (studio.view.value === "map" && studio.map.details.value) studio.map.details.value = false;
  else if (studio.view.value === "metadata" || studio.view.value === "map") studio.setView("content");
  else if (studio.searching.value) { studio.query.value = ""; studio.searching.value = false; }
  else if (studio.railFilter.value) studio.railFilter.value = "";
  else return false;
  return true;
}

/** Escape closes the innermost open thing, and leaving warns only when unsaved text could not be kept. */
export function bindStudioKeys(scope: Scope, studio: StudioState, assets: AssetsState | null): void {
  scope.onActivate(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || composing(event)) return;
      if (layerOpen()) return;
      if (stepBack(studio, assets)) event.preventDefault();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      const { drafts, stored } = studio.site.drafts;
      if (drafts.value.size > 0 && !stored.value) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("beforeunload", onLeave); };
  });
}
