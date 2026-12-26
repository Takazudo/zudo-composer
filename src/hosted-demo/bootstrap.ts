import { assets as bundledAsset } from "virtual:hosted-demo-seed";
import { project } from "virtual:demo-editor-project";
import { createProductionProviderIntegration } from "../app/provider-integration";
import { computeSiteProjectRevision } from "../app/empty-site-project";
import { validateSiteProject } from "../site-project";
import { activeSiteProjectValidationContext } from "../app/site-project-manifest";
import { isWorkingPreviewPath } from "../features/delivery/routing";
import { createDemoWorkspaceProviders } from "./workspaces";
import { createDemoAsset, sha256 } from "./assets";
import { openKeptWorkspace } from "./kept";

/**
 * A visitor's files are in this tab alone, and only a service worker can hand them to the pages that show them. A
 * browser that allows none (some private windows, the browsers inside other apps) or takes too long opens the demo
 * without these pictures.
 */
async function serveFilesFromThisTab(): Promise<void> {
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!workers) return;
  const controlled = new Promise<void>((resolve) => {
    if (workers.controller) resolve();
    else workers.addEventListener("controllerchange", () => resolve(), { once: true });
  });
  await Promise.race([
    workers.register("/hosted-demo-assets-worker.js", { scope: "/", updateViaCache: "none" }).then(() => controlled),
    new Promise((resolve) => setTimeout(resolve, 10_000)),
  ]).catch(() => undefined);
}

/** The bundled sample as a workspace of this document, with its files served by the demo's service worker. With `keep` it is the browser's own copy: a visitor's edits are in it. */
export async function createHostedDemoIntegration({ keep = false } = {}) {
  const validated = validateSiteProject(project, activeSiteProjectValidationContext);
  if (!validated.ok) throw new Error("Bundled demo project is incompatible with the configured component pack.");
  const served = serveFilesFromThisTab();
  const sourceRevision = await computeSiteProjectRevision(validated.project);
  const kept = keep ? await openKeptWorkspace(await sha256(new TextEncoder().encode(JSON.stringify([sourceRevision, bundledAsset])))) : undefined;
  const assets = await createDemoAsset(bundledAsset, kept?.assets);
  const createProviders = createDemoWorkspaceProviders(kept);
  const integration = createProductionProviderIntegration({ project: validated.project, sourceRevision, createProviders, assetProvider: assets.provider, publishedContent: async () => validated.project.providers.content });
  const answer = async (port: MessagePort, pathname: string) => { await assets.refresh(); port.postMessage(assets.readUrl(pathname)); };
  navigator.serviceWorker?.addEventListener("message", (event) => { if (event.data?.type === "hosted-demo-assets" && event.ports[0]) void answer(event.ports[0], event.data.pathname); });
  await served;
  return { integration, assets, answer, reset: kept && (async () => { await assets.startOver(); await createProviders.startOver(); }) };
}
/** The editor's own document: it also answers the files of its preview frames, and opens a file in its own tab. */
export async function bootstrapHostedDemo() {
  const { integration, assets, answer, reset } = await createHostedDemoIntegration({ keep: true });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.data?.type !== "hosted-demo-frame-assets" || !event.ports[0]) return;
    const frame = [...document.querySelectorAll("iframe")].find((frame) => {
      const { pathname } = new URL(frame.src, location.href);
      return frame.contentWindow === event.source && (pathname === "/composer/preview" || isWorkingPreviewPath(pathname));
    });
    if (frame) void answer(event.ports[0], event.data.pathname);
  });
  document.addEventListener("click", (event) => {
    const anchor = (event.target as Element | null)?.closest?.("a");
    if (!anchor || anchor.target !== "_blank") return;
    const url = new URL(anchor.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/uploaded-assets/")) return;
    const value = assets.readUrl(url.pathname); if (!value) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const address = assets.provider.previewUrl!(value.url);
    window.open(address, "_blank", "noopener");
  }, true);
  return { integration, reset };
}
