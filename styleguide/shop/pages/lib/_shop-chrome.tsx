import type { ContentView } from "@takazudo/zfb/content";
import { routeContext } from "virtual:zudo-doc-route-context";
import type { RouteContextPayload } from "@takazudo/zudo-doc/route-context";
import { createChromeLoader } from "@takazudo/zudo-doc/chrome";
import { resolveThemePackSsrSlug } from "@takazudo/zudo-doc/theme";
import {
  buildNavNodes,
  createCatalog,
  catalogEntriesFromDescriptors,
} from "@takazudo/zudo-sg/registry";
import { storyDescriptors } from "../../src/styleguide/descriptors";
import { chromeBindings } from "./_chrome-bindings";
const payload = routeContext as unknown as RouteContextPayload;
// Route context and chrome for one content revision of the request's view.
const loadPage = createChromeLoader(payload, chromeBindings);
export const catalog = createCatalog(
  catalogEntriesFromDescriptors(storyDescriptors),
  { categoryOrder: ["Chrome", "Layout", "Catalog", "Content", "Product", "Cart"] },
);
export async function shopChrome(content: ContentView, title: string, slug: string) {
  const { routeCtx, chrome } = await loadPage(content);
  const navNodes = buildNavNodes(catalog, { withBase: routeCtx.withBase });
  const {
    HeadWithDefaults,
    HeaderWithDefaults,
    FooterWithDefaults,
    BodyEndIslands,
  } = chrome;
  const lang = routeCtx.defaultLocale;
  return {
    title: chrome.composeMetaTitle(title),
    lang,
    navNodes,
    sidebarToggle: Boolean(routeCtx.settings.sidebarToggle),
    enableClientRouter: Boolean(routeCtx.settings.dynamicPageTransition),
    noindex: Boolean(routeCtx.settings.noindex),
    dataThemePack: resolveThemePackSsrSlug(
      routeCtx.themePackRegistry ?? null,
      routeCtx.settings,
    ),
    head: <HeadWithDefaults title={title} />,
    header: (
      <HeaderWithDefaults
        lang={lang}
        currentPath={routeCtx.withBase(`/components/${slug}`)}
        sidebarNodes={navNodes}
        currentSlug={slug}
      />
    ),
    footer: <FooterWithDefaults lang={lang} />,
    bodyEnd: (
      <>
        <BodyEndIslands basePath="/" />
        <div hidden data-sg-engine-route />
      </>
    ),
  };
}
