// The hosted editor's integration: the bundled project, with Content saved to the hosted workspace.
import { project } from "virtual:demo-editor-project";
import { hostedAuthoring } from "virtual:hosted-authoring-app";
import { createProductionProviderIntegration } from "../../app/provider-integration";
import { computeSiteProjectRevision } from "../../app/empty-site-project";
import { authoringFetch } from "../../shared/authoring-fetch";
import { validateSiteProject } from "../../site-project";
import { activeSiteProjectValidationContext } from "../../app/site-project-manifest";
import { createHostedWorkspaceProviders } from "./providers";
import { hostedHostPages, hostedPublishedContent, hostedPublishing } from "./site";
import { hostedAssets, keepsUploads } from "./assets";

/** How often an open editor looks for another member's saves while it has focus. */
export const HOSTED_WATCH_INTERVAL_MS = 30_000;

/** Another member's save is noticed on focus and every 30 seconds; the app compares tokens itself. */
export function watchHostedChanges(listener: (stores: ReadonlySet<string>) => void, target: Pick<Window, "addEventListener" | "removeEventListener"> = window, interval = HOSTED_WATCH_INTERVAL_MS): () => void {
  const look = () => listener(new Set(["content"]));
  const onVisible = () => { if (document.visibilityState === "visible") look(); };
  target.addEventListener("focus", look);
  document.addEventListener("visibilitychange", onVisible);
  const timer = setInterval(() => { if (document.visibilityState === "visible") look(); }, interval);
  return () => { target.removeEventListener("focus", look); document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
}

/** For the editor (`editing`), or for a document that only shows the site and does without what it cannot get and does not need. */
export async function createHostedAuthoringIntegration({ editing = false, fetchImpl = authoringFetch }: { editing?: boolean; fetchImpl?: typeof fetch } = {}) {
  const { authoringBase } = hostedAuthoring;
  const validated = validateSiteProject(project, activeSiteProjectValidationContext);
  if (!validated.ok) throw new Error("The bundled project does not fit the configured component pack. Rebuild the editor.");
  const [publishing, uploads] = await Promise.all([editing ? hostedPublishing(authoringBase, fetchImpl) : null, keepsUploads(authoringBase, fetchImpl)]);
  return createProductionProviderIntegration({
    project: validated.project,
    sourceRevision: await computeSiteProjectRevision(validated.project),
    createProviders: createHostedWorkspaceProviders({ ...hostedAuthoring, fetchImpl }),
    // Uploads are kept by the authoring server (R2 bytes, D1 catalog). When it does not answer, the editor still has its Assets, which say so and offer to try again.
    assetProvider: uploads ?? editing ? hostedAssets(authoringBase, hostedAuthoring.siteFiles, fetchImpl) : null,
    publishedContent: hostedPublishedContent(authoringBase, fetchImpl),
    // Pages drawn by the site's own renderer on the server; without a host document the app draws them itself.
    ...(hostedAuthoring.hostPages ? { hostPages: hostedHostPages(authoringBase, fetchImpl) } : {}),
    watchElsewhere: (listener) => watchHostedChanges(listener),
    ...(publishing ? { publishing } : {}),
    ...(hostedAuthoring.accountLinks.length ? { account: { links: hostedAuthoring.accountLinks } } : {}),
  });
}
