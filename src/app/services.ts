import type { FrameState } from "./frame/frame-state";
import type { ProductionProviderIntegration } from "./provider-integration";
import type { SiteData } from "./studio/site-data";

/** What `App` hands the editor. Another workspace mounts the editor anew, so it reads these once. */
export interface AppServices {
  /** The providers of the open workspace; whatever has unfinished writes registers on its `sessions`. */
  readonly integration: ProductionProviderIntegration;
  /** The rail, the split, the full preview and short messages. */
  readonly frame: FrameState;
  /** Pages, Entries and unsaved edits of the open project; started by whoever shows it first. */
  readonly site: SiteData;
}
