/// <reference path="./features/composer/pack-config.d.ts" />
import { mountOwned } from "./runtime";
import { hostDocumentPreviewConfigured, hostPreviewBoundary } from "./features/delivery/host-preview-policy";
import { isLivePageFrame } from "./features/delivery/live-page-protocol";
import { isSitePath, isWorkingPreviewPath } from "./features/delivery/routing";
import { bootstrapTheme, createThemeController } from "./theme/theme";

const root = document.querySelector("#app");
if (!root) throw new Error("Missing #app mount point");

const pathname = window.location.pathname;

const hostBoundary = hostPreviewBoundary(pathname, hostDocumentPreviewConfigured);
if (hostBoundary) {
  const { HostPreviewBoundary } = await import("./features/delivery/host-preview-unavailable");
  mountOwned(HostPreviewBoundary, { kind: hostBoundary }, { parent: root, name: "HostPreviewBoundary" });
} else if (isLivePageFrame()) {
  const [{ mountLivePage }, { activeComponentProvider }] = await Promise.all([
    import("./features/delivery/visitor-entry"),
    import("./features/composer/active-pack"),
  ]);
  mountLivePage(root, activeComponentProvider.pack);
} else if (isSitePath(pathname) || isWorkingPreviewPath(pathname)) {
  // A visitor document: the host's stylesheet and the visitor sheet only, and
  // no theme bootstrap, so the preview matches what a visitor is served.
  const [{ mountSitePreview }, { activatedDeliverySource }, { activeComponentProvider }, { createProductionProviderIntegration }, { hostPresentation: declared }] = await Promise.all([
    import("./features/delivery/visitor-entry"),
    import("./features/delivery/activated-source"),
    import("./features/composer/active-pack"),
    import("./app/provider-integration"),
    import("./app/host-presentation"),
  ]);
  mountSitePreview(root, isSitePath(pathname)
    ? { ...activatedDeliverySource(activeComponentProvider), declared }
    : { kind: "working-preview", providers: createProductionProviderIntegration(), basePath: "/website-preview", declared });
} else {
  // This is deliberately synchronous and precedes every CSS import, including
  // direct route refreshes. The document of formatted text later takes light or
  // dark from the editor around it and installs no listeners of its own for it.
  const initialTheme = bootstrapTheme();
  if (pathname === "/composer/preview") {
    void import("./features/composer/preview/preview-entry").then(({ mountComposerPreview }) => mountComposerPreview(root));
  } else {
    const themeController = createThemeController(initialTheme);
    import.meta.hot?.dispose(() => themeController.dispose());
    // The editor looks the same on every host: the host's stylesheet belongs to
    // the documents that show its pages, never to this one.
    await import("./chrome-reset.css");
    await import("./style.css");
    const { App } = await import("./App");
    mountOwned(App, { themeController }, { parent: root, name: "App" });
  }
}
