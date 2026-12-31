/// <reference path="../../features/composer/pack-config.d.ts" />
// Dedicated hosted-editor build entry; never imported by the installed local tool.
import { hostedAuthoring } from "virtual:hosted-authoring-app";
import { initializeHostedEditorLocale } from "../../app/editor-locale";
import { openEditor } from "../../app/open-editor";
import { isLivePageFrame } from "../../features/delivery/live-page-protocol";
import { isSitePath, isWorkingPreviewPath } from "../../features/delivery/routing";
import { authoringFetch } from "../../shared/authoring-fetch";
import { bootstrapTheme, createThemeController } from "../../theme/theme";
import { askAhead } from "./ahead";
import { shareTheme } from "./theme-cookie";

const root = document.querySelector("#app");
if (!root) throw new Error("Missing #app mount point");

const pathname = window.location.pathname;
const failed = (error: unknown): never => {
  root.textContent = error instanceof Error ? error.message : "The CMS editor could not start. Reload to retry.";
  throw error;
};

if (isLivePageFrame()) {
  const [{ mountLivePage }, { activeComponentProvider }] = await Promise.all([
    import("../../features/delivery/visitor-entry"),
    import("../../features/composer/active-pack"),
  ]);
  mountLivePage(root, activeComponentProvider.pack);
} else if (isSitePath(pathname) || isWorkingPreviewPath(pathname)) {
  // A visitor document of the saved workspace: the host's stylesheet and the visitor sheet only.
  const [{ mountSitePreview }, { createHostedAuthoringIntegration }, { hostPresentation: declared }] = await Promise.all([
    import("../../features/delivery/visitor-entry"),
    import("./bootstrap"),
    import("../../app/host-presentation"),
  ]);
  const integration = await createHostedAuthoringIntegration().catch(failed);
  mountSitePreview(root, { kind: "working-preview", providers: integration, basePath: isSitePath(pathname) ? "/site" : "/website-preview", declared });
} else {
  // Synchronous and before every CSS import, as in the local editor.
  const initialTheme = bootstrapTheme();
  if (pathname === "/composer/preview") {
    void import("../../features/composer/preview/preview-entry").then(({ mountComposerPreview }) => mountComposerPreview(root));
  } else {
    const themeController = createThemeController(initialTheme);
    shareTheme(themeController);
    const ahead = askAhead(hostedAuthoring, authoringFetch);
    const labels = initializeHostedEditorLocale(document.documentElement, navigator.language);
    await openEditor({ root, labels }, async (loadPart) => {
      const { createHostedAuthoringIntegration } = await loadPart(import("./bootstrap"));
      return { themeController, integration: await createHostedAuthoringIntegration({ editing: true, fetchImpl: ahead }) };
    });
  }
}
