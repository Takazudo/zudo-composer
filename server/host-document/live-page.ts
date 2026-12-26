// The site as the editor wants to see it: the saved project with the Entries
// the browser names in place of its own, compiled the way a preview compiles.

import { createHash } from "node:crypto";
import type { ComponentPackManifest } from "@zudo-composer/component-contract";
import { z } from "zod";
import type { VersionedAssetStore } from "../../src/assets/library";
import { assetPinKey } from "../../src/assets/model";
import { createAssetReferenceLock, resolvePinnedAsset, type AssetReferenceLock, type LockedAssetPin, type ManagedAssetReference } from "../../src/assets/references";
import { createComponentCatalog, type ComponentCatalog } from "../../src/composer/model/types";
import { validateContentEntryRecord, type ContentEntryRecord } from "../../src/content/model";
import { resolveSiteProjectAsset } from "../../src/site-project/assets/impact";
import { compileSiteProject } from "../../src/site-project/compiler";
import type { SiteCompiledRoute } from "../../src/site-project/compiler/types";
import type { SiteProject } from "../../src/site-project/model/types";
import type { AuthoringWorkspaceSnapshot } from "../authoring-workspace/capture";

const name = z.string().min(1);
const record = z.custom<ContentEntryRecord>((value) => validateContentEntryRecord(value).ok);

export const pageDocumentInput = z.object({
  workspaceId: name,
  pathname: z.string().startsWith("/").max(8192),
  /** Entries as the page should read them, including any that were never saved. */
  entries: z.array(z.object({ providerId: name, record }).strict()).max(5000),
  /** Saved Entries the page should do without. */
  without: z.array(z.object({ providerId: name, modelId: name, recordId: name }).strict()).max(5000),
}).strict();
export type EntryChanges = Pick<z.infer<typeof pageDocumentInput>, "entries" | "without">;

export interface LiveSite {
  /** Names the capture and the changes together. */
  readonly revision: string;
  readonly project: SiteProject;
  readonly pins: AssetReferenceLock["pins"];
  /** One page, compiled alone: a preview shows one at a time. */
  page(pathname: string): Promise<SiteCompiledRoute | undefined>;
  pages(): Promise<readonly SiteCompiledRoute[]>;
}

/** Original and Draft are looked at in turn, so the last few sites stay compiled. */
const KEPT = 4;

const refuse = (code: string, message: string): never => { throw Object.assign(new Error(message), { code }); };

function projectWithEntries(project: SiteProject, { entries, without }: EntryChanges): SiteProject {
  const known = new Set(project.providers.content.flatMap(({ id, models }) => models.map((model) => `${id}/${model.id}`)));
  if (entries.some(({ providerId, record }) => !known.has(`${providerId}/${record.modelId}`))) refuse("not-found", "An Entry names a Content type this project does not have.");
  const content = project.providers.content.map((provider) => {
    const own = new Map(entries.filter(({ providerId }) => providerId === provider.id).map(({ record }) => [`${record.modelId}/${record.id}`, record]));
    const out = new Set(without.filter(({ providerId }) => providerId === provider.id).map(({ modelId, recordId }) => `${modelId}/${recordId}`));
    if (!own.size && !out.size) return provider;
    const kept = provider.entries.filter((entry) => !out.has(`${entry.modelId}/${entry.id}`)).map((entry) => {
      const key = `${entry.modelId}/${entry.id}`;
      const next = own.get(key) ?? entry;
      own.delete(key);
      return next;
    });
    return { ...provider, entries: [...kept, ...own.values()] };
  });
  return { ...project, providers: { ...project.providers, content } };
}

/** The saved lock with the files an unsaved edit chose. One that cannot be resolved stays out; the page then shows without it. */
async function lockWithEntries(project: SiteProject, catalog: ComponentCatalog, { lock, snapshot }: AuthoringWorkspaceSnapshot["assets"], store: () => Promise<VersionedAssetStore>): Promise<AssetReferenceLock> {
  const available = (ref: ManagedAssetReference) => snapshot.records.some((asset) => asset.id === ref.assetId && asset.document.state === "active"
    && (!("versionId" in ref) || asset.document.versions.some(({ id }) => id === ref.versionId)));
  const chosen = resolveSiteProjectAsset(project, catalog, { lock }).index.references.map(({ ref }) => ref)
    .filter((ref) => ref.providerId === lock.providerId && !resolvePinnedAsset(ref, lock) && available(ref));
  if (!chosen.length) return lock;
  const added = await createAssetReferenceLock(await store(), chosen, snapshot);
  if (added.status !== "ready") return lock;
  const pins = new Map([...lock.pins, ...added.lock.pins].map((pin): [string, LockedAssetPin] => [assetPinKey(pin), pin]));
  return { ...lock, pins: [...pins].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, pin]) => pin) };
}

export function createLiveSites(manifest: ComponentPackManifest, store: () => Promise<VersionedAssetStore>) {
  const catalog = createComponentCatalog(manifest);
  let capture: AuthoringWorkspaceSnapshot | undefined;
  const sites = new Map<string, LiveSite>();
  return async (snapshot: AuthoringWorkspaceSnapshot, { entries, without }: EntryChanges): Promise<LiveSite> => {
    if (snapshot !== capture) { capture = snapshot; sites.clear(); }
    const key = JSON.stringify([entries, without]);
    const known = sites.get(key);
    if (known) { sites.delete(key); sites.set(key, known); return known; }
    const project = projectWithEntries(snapshot.project, { entries, without });
    const assetLock = entries.length ? await lockWithEntries(project, catalog, snapshot.assets, store) : snapshot.assets.lock;
    const compile = async (pathname?: string) => {
      const compiled = await compileSiteProject(project, { componentCatalog: catalog, policy: "authoring-preview", unfinishedEntries: true, assetLock, pathname });
      return compiled.status === "ready" ? compiled.build.routes : compiled.routes;
    };
    const compiledPages = new Map<string, SiteCompiledRoute | undefined>();
    const site: LiveSite = {
      revision: entries.length + without.length ? createHash("sha256").update(snapshot.digest).update(key).digest("hex") : snapshot.digest,
      project, pins: assetLock.pins,
      async page(pathname) {
        if (!compiledPages.has(pathname)) compiledPages.set(pathname, (await compile(pathname))[0]);
        return compiledPages.get(pathname);
      },
      pages: () => compile(),
    };
    if (snapshot === capture) {
      sites.set(key, site);
      if (sites.size > KEPT) sites.delete(sites.keys().next().value!);
    }
    return site;
  };
}
