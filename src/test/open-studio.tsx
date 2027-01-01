// The editor's state over a project held in memory, with an address bar and
// without its screens. Pass `children` to draw something on that state.

import { getScope, signal, type Child } from "@takazudo/zfb/zudo-react";
import { expect, vi } from "vitest";
import type { EditorLabels } from "../app/editor-locale";
import { createFrameState } from "../app/frame/frame-state";
import type { HostPresentation } from "../app/host-presentation";
import type { ContentPublishing } from "../app/provider-integration";
import { createSiteData, type SiteDataOptions } from "../app/studio/site-data";
import { createStudioState, type StudioState, type StudioStateOptions } from "../app/studio/studio-state";
import { createTypeOrder } from "../app/studio/type-order";
import { activeComponentProvider } from "../features/composer/active-pack";
import type { SiteProject } from "../site-project/model/types";
import { render, settle, type RenderResult } from "./render";

export interface OpenStudioOptions extends Partial<HostPresentation> {
  at?: string;
  labels?: EditorLabels;
  /** Where the project's components come from; the demo pack without one. */
  pack?: Pick<SiteDataOptions, "catalog" | "manifest">;
  /** What visitors see: the project itself by default, null when the project cannot say. */
  published?: SiteProject | null;
  /** What the browser still keeps from an earlier visit. */
  stored?: Readonly<Record<string, string>>;
  publishing?: ContentPublishing;
  /** Where Entries are saved to; nowhere by default. */
  store?: StudioStateOptions["store"];
  children?: (studio: StudioState) => Child;
}

export interface OpenStudio {
  readonly studio: StudioState;
  readonly view: RenderResult;
  /** The address bar's path and query. */
  address(): string;
  /** Follows a link from outside the editor, or Back. */
  visit(href: string): Promise<void>;
}

const address = () => window.location.pathname + window.location.search;

export async function openStudio(project: SiteProject, { at = "/sitemapper", labels, pack = activeComponentProvider, published = project, stored = {}, publishing, store = () => undefined, children, ...presentation }: OpenStudioOptions = {}): Promise<OpenStudio> {
  window.localStorage.clear();
  for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, value);
  window.history.replaceState(null, "", at);
  const location = signal(address());
  const shown: HostPresentation = { components: {}, entries: {}, pageMetadata: [], createLimits: {}, ...presentation };
  const site = createSiteData({
    source: { getCurrentSiteProject: async () => ({ status: "ready", project }), subscribeChanges: () => () => {}, readPublishedContent: async () => published?.providers.content ?? null },
    catalog: pack.catalog, manifest: pack.manifest, presentation: shown, draftScope: ({ id }) => id,
  });
  let studio: StudioState | undefined;
  function Host(): Child {
    const scope = getScope();
    studio = createStudioState({ scope, site, frame: createFrameState(scope, labels), location, presentation: shown, order: createTypeOrder(), store, publishing });
    scope.onActivate(() => {
      const follow = () => { location.value = address(); };
      const events = ["workspace-route-selection", "popstate"];
      for (const type of events) window.addEventListener(type, follow);
      return () => { for (const type of events) window.removeEventListener(type, follow); };
    });
    scope.onCleanup(() => site.dispose());
    return children?.(studio) ?? null;
  }
  const view = render(<Host />);
  site.start();
  await vi.waitFor(() => expect([site.error.value, site.index.value !== null]).toEqual([null, true]));
  await settle();
  return {
    studio: studio!, view, address,
    async visit(href) {
      window.history.pushState(null, "", href);
      window.dispatchEvent(new PopStateEvent("popstate"));
      await settle();
    },
  };
}
