/// <reference path="../features/composer/pack-config.d.ts" />
// Dedicated hosted build entry; never imported by the installed local tool.
import { mountOwned } from "../runtime";
import { isLivePageFrame } from "../features/delivery/live-page-protocol";
import { isSitePath, isWorkingPreviewPath } from "../features/delivery/routing";
import { bootstrapTheme, createThemeController } from "../theme/theme";
import { framedBySameOriginEditor } from "./framing";

const root = document.querySelector("#app");
if (!root) throw new Error("Missing #app mount point");

const pathname = window.location.pathname;
const failed = (error: unknown): never => {
  root.textContent = error instanceof Error ? error.message : "Hosted demo could not initialize. Reload to retry.";
  throw error;
};

if (isLivePageFrame()) {
  (await import("./frame-assets")).installComposerDemoAsset();
  const [{ mountLivePage }, { activeComponentProvider }] = await Promise.all([
    import("../features/delivery/visitor-entry"),
    import("../features/composer/active-pack"),
  ]);
  mountLivePage(root, activeComponentProvider.pack);
} else if (isSitePath(pathname) || isWorkingPreviewPath(pathname)) {
  // A visitor document: the host's stylesheet and the visitor sheet only, and
  // no theme bootstrap, so the preview matches what a visitor is served.
  // Both base paths deliver the working preview because the hosted demo has no
  // activated release, and a reload — which has no `#demoPreview` token, the
  // preview document strips it before the exchange — falls back to the
  // bundled public sample.
  const [{ mountSitePreview }, { createHostedDemoIntegration }, { hostPresentation: declared }] = await Promise.all([
    import("../features/delivery/visitor-entry"),
    import("./bootstrap"),
    import("../app/host-presentation"),
  ]);
  const { integration } = await createHostedDemoIntegration().catch(failed);
  mountSitePreview(root, { kind: "working-preview", providers: integration, basePath: isSitePath(pathname) ? "/site" : "/website-preview", declared }, { hostedDemo: !framedBySameOriginEditor() });
} else {
  // This is deliberately synchronous and precedes every CSS import, including
  // direct route refreshes. The isolated preview later accepts only its host's
  // resolved light/dark session value and does not install host-side listeners.
  const initialTheme = bootstrapTheme();
  if (pathname === "/composer/preview") {
    (await import("./frame-assets")).installComposerDemoAsset();
    void import("../features/composer/preview/preview-entry").then(({ mountComposerPreview }) => mountComposerPreview(root));
  } else {
    const themeController = createThemeController(initialTheme);
    import.meta.hot?.dispose(() => themeController.dispose());
    // The editor looks the same on every host: the host's stylesheet belongs to
    // the documents that show its pages, never to this one.
    await import("../chrome-reset.css");
    await import("../style.css");
    const { App } = await import("../App");
    const demo = await (await import("./bootstrap")).bootstrapHostedDemo().catch(failed);
    mountOwned(App, { themeController, integration: demo?.integration, hostedDemo: Boolean(demo), onIntegration: demo?.onIntegration, mountPreviewFrame: demo?.mountPreviewFrame }, { parent: root, name: "App" });
  }
}
