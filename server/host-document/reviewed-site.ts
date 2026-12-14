import { compileAuthoringWorkspaceSnapshot, type CompileAuthoringWorkspaceSnapshotOptions } from "../authoring-workspace/capture";
import { hostRoute, rendererAssetPins } from "./render";
import type { HostDocumentRenderer } from "./types";

/** Offline only. The caller supplies the independently retained approval and trusted renderer.
 * Never look up a working provider, resolve a head version or inject the authoring bridge. */
export async function renderReviewedHostSite(options: CompileAuthoringWorkspaceSnapshotOptions & {
  approvedDigest: string;
  host: HostDocumentRenderer;
}) {
  const { approvedDigest, host, pack } = options;
  const snapshot = structuredClone(options.snapshot);
  if (!/^[a-f0-9]{64}$/.test(approvedDigest) || approvedDigest !== snapshot.digest)
    throw new Error("The capture differs from the approved revision.");
  const compiled = await compileAuthoringWorkspaceSnapshot({ ...options, snapshot });
  const documents: { pathname: string; html: string }[] = [];
  for (const source of compiled.build.routes) {
    const { route, targets } = hostRoute(source);
    const { pathname } = route;
    const html = await host.renderDocument({
      purpose: "visitor", route, targets, assetPins: rendererAssetPins(snapshot.assets.lock.pins), project: structuredClone(compiled.project),
      identity: {
        workspaceId: snapshot.workspaceId, revision: approvedDigest, pathname,
        packId: pack.manifest.packId, packVersion: pack.manifest.packVersion,
        rendererId: snapshot.renderer.id, rendererVersion: snapshot.renderer.version, rendererDigest: snapshot.renderer.digest,
      },
    });
    if (typeof html !== "string" || !/<head[\s>]/i.test(html) || !/<\/body\s*>/i.test(html))
      throw new Error("The visitor renderer must return a complete document.");
    if (/data-composer-(?:target|selected)|zudo-host-document-v1|__zudo-native-edit|__zudo_composer_|data-zc-inline-editing/i.test(html))
      throw new Error("Authoring markers are forbidden in visitor output.");
    documents.push({ pathname, html });
  }
  return { revision: approvedDigest, projectSourceRevision: compiled.projectSourceRevision, documents, assetFiles: compiled.assetFiles };
}
