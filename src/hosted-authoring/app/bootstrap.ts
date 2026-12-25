// The hosted editor's integration: the bundled project, with Content saved to the hosted workspace.
import { project } from "virtual:demo-editor-project";
import { hostedAuthoring } from "virtual:hosted-authoring-app";
import { createProductionProviderIntegration } from "../../app/provider-integration";
import { computeSiteProjectRevision } from "../../app/empty-site-project";
import { validateSiteProject } from "../../site-project";
import { activeSiteProjectValidationContext } from "../../app/site-project-manifest";
import { createHostedWorkspaceProviders } from "./providers";
import { hostedHostPages, hostedPublishedContent, hostedPublishing } from "./site";
import { hostedAssets } from "./assets";

/** How often an open editor looks for another member's saves while it has focus. */
export const HOSTED_WATCH_INTERVAL_MS = 30_000;

/** Another member's save is noticed on focus and every 30 seconds; the app compares tokens itself. */
export function watchHostedChanges(listener: (stores: ReadonlySet<string> | null) => void, target: Pick<Window, "addEventListener" | "removeEventListener"> = window, interval = HOSTED_WATCH_INTERVAL_MS): () => void {
  const look = () => listener(new Set(["content"]));
  const onVisible = () => { if (document.visibilityState === "visible") look(); };
  target.addEventListener("focus", look);
  document.addEventListener("visibilitychange", onVisible);
  const timer = setInterval(() => { if (document.visibilityState === "visible") look(); }, interval);
  return () => { target.removeEventListener("focus", look); document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
}

export async function createHostedAuthoringIntegration() {
  const validated = validateSiteProject(project, activeSiteProjectValidationContext);
  if (!validated.ok) throw new Error("The bundled project does not fit the configured component pack. Rebuild the editor.");
  const [publishing, assetProvider] = await Promise.all([hostedPublishing(hostedAuthoring.authoringBase), hostedAssets(hostedAuthoring.authoringBase, hostedAuthoring.siteFiles)]);
  return createProductionProviderIntegration({
    project: validated.project,
    sourceRevision: await computeSiteProjectRevision(validated.project),
    createProviders: createHostedWorkspaceProviders(hostedAuthoring),
    // Uploads are kept by the authoring server (R2 bytes, D1 catalog); null when it has no upload storage.
    assetProvider,
    publishedContent: hostedPublishedContent(hostedAuthoring.authoringBase),
    // Pages drawn by the site's own renderer on the server; without a host document the app draws them itself.
    ...(hostedAuthoring.hostPages ? { hostPages: hostedHostPages(hostedAuthoring.authoringBase) } : {}),
    watchElsewhere: (listener) => watchHostedChanges(listener),
    ...(publishing ? { publishing } : {}),
    ...(hostedAuthoring.accountLinks.length ? { account: { links: hostedAuthoring.accountLinks } } : {}),
  });
}
