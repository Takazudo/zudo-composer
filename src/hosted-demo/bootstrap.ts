import { assets as bundledAsset } from "virtual:hosted-demo-seed";
import { project } from "virtual:demo-editor-project";
import { createProductionProviderIntegration } from "../app/provider-integration";
import { computeSiteProjectRevision } from "../app/empty-site-project";
import { validateSiteProject } from "../site-project";
import { activeSiteProjectValidationContext } from "../app/site-project-manifest";
import { isWorkingPreviewPath } from "../features/delivery/routing";
import { createDemoWorkspaceProviders } from "./workspaces";
import { createDemoAsset, sha256, type DemoAssetSeed } from "./assets";
import { openKeptWorkspace } from "./kept";
/** The bundled sample as a workspace of this document, with its files served by the demo's service worker. With `keep` it is the browser's own copy: a visitor's edits are in it. */
export async function createHostedDemoIntegration({ keep = false } = {}) {
  const validated = validateSiteProject(project, activeSiteProjectValidationContext);
  if (!validated.ok) throw new Error("Bundled demo project is incompatible with the configured component pack.");
  const assetSeed: DemoAssetSeed = { snapshot: bundledAsset, bytes: {} };
  await Promise.all(bundledAsset.records.flatMap((r) => r.document.versions).map(async (v) => { const response = await fetch(`${v.url}?hosted-demo-seed=1`, { signal: AbortSignal.timeout(15000) }); if (!response.ok) throw new Error(`Demo assets could not load: ${v.url}`); assetSeed.bytes[v.checksum] = new Uint8Array(await response.arrayBuffer()); }));
  const sourceRevision = await computeSiteProjectRevision(validated.project);
  const kept = keep ? await openKeptWorkspace(await sha256(new TextEncoder().encode(JSON.stringify([sourceRevision, bundledAsset])))) : undefined;
  const assets = await createDemoAsset(assetSeed, kept?.assets);
  const integration = createProductionProviderIntegration({ project: validated.project, sourceRevision, createProviders: createDemoWorkspaceProviders(kept), assetProvider: assets.provider, publishedContent: async () => validated.project.providers.content });
  const answer = async (port: MessagePort, pathname: string) => { await assets.refresh(); port.postMessage(assets.readUrl(pathname)); };
  if (!("serviceWorker" in navigator)) throw new Error("The hosted demo requires service-worker support.");
  navigator.serviceWorker.addEventListener("message", (event) => { if (event.data?.type === "hosted-demo-assets" && event.ports[0]) void answer(event.ports[0], event.data.pathname); });
  await Promise.race([navigator.serviceWorker.register("/hosted-demo-assets-worker.js", { scope: "/", updateViaCache: "none" }), new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("Demo assets registration timed out. Reload to retry.")), 10000))]);
  await Promise.race([new Promise<void>((resolve) => { if (navigator.serviceWorker.controller) resolve(); else navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true }); }), new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("Demo assets setup timed out. Reload to retry.")), 10000))]);
  return { integration, assets, answer, kept };
}
/** The editor's own document: it also answers the files of its preview frames, and opens a file in its own tab. */
export async function bootstrapHostedDemo() {
  const { integration, assets, answer, kept } = await createHostedDemoIntegration({ keep: true });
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
    const objectUrl = URL.createObjectURL(new Blob([value.bytes], { type: value.mimeType }));
    window.open(objectUrl, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  }, true);
  // The other tabs still hold what is removed here, and would save it again.
  const resets = new BroadcastChannel("zudo-composer-demo-reset");
  resets.addEventListener("message", () => location.reload());
  return { integration, reset: kept && (async () => { await kept.clear(); resets.postMessage(null); }) };
}
