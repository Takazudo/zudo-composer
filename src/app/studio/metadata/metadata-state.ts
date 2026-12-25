import { computed, type ReadonlySignal, type Scope, signal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { memo } from "../../../components/reactive";
import type { ContentAssetUse } from "../../../content";
import type { FieldControlServices } from "../../../features/content/field-services";
import { subscribePersistenceChanges } from "../../../shared/persistence-generation";
import type { PageMetadata, SiteHead } from "../../../site-project/page-head";
import type { EntryValues } from "../entry-drafts";
import { entryKey, projectEntry } from "../entry-refs";
import type { StudioState } from "../studio-state";

export interface OpenMetadata {
  readonly pathname: string;
  /** The Entry that describes the page. */
  readonly key: string;
  readonly fields: PageMetadata;
  /** The page shows the same title, so one edit changes both. */
  readonly shared: boolean;
}

/** The metadata of the open page. It stays the same object while only its values change. */
export function openMetadata(studio: StudioState): ReadonlySignal<OpenMetadata | null> {
  return memo(() => {
    const page = studio.page.value;
    return page?.metadata ? { pathname: page.pathname, key: entryKey(page.metadata), fields: page.metadata, shared: page.metadataShared } : null;
  }, (left, right) => left === right || (left !== null && right !== null && JSON.stringify(left) === JSON.stringify(right)));
}

export function siteHead(studio: StudioState): SiteHead {
  return studio.presentation.site ?? { name: studio.site.saved.value?.name ?? "" };
}

/** The values the preview speaks of: what visitors see, or what is being typed. */
export function shownValues({ site, version }: StudioState, { key, fields }: OpenMetadata): ReadonlySignal<EntryValues> {
  return computed(() => {
    if (version.value === "original") return projectEntry(site.published.value ?? site.saved.value, fields)?.values ?? {};
    return site.drafts.drafts.value.get(key)?.values ?? projectEntry(site.saved.value, fields)?.values ?? {};
  });
}

export function templateName({ templateName: name, templateId }: PageMetadata): string {
  const words = name ?? templateId.replaceAll(/[-_]+/g, " ");
  return words.charAt(0).toLocaleUpperCase() + words.slice(1);
}

export interface SocialImage {
  readonly name: string;
  readonly url: string;
}

export const imageUse = (value: JsonValue | undefined): Extract<ContentAssetUse, { kind: "image" }> | undefined => {
  const use = value !== null && typeof value === "object" && !Array.isArray(value) ? value as unknown as Partial<ContentAssetUse> : undefined;
  return use?.kind === "image" && use.asset ? use as Extract<ContentAssetUse, { kind: "image" }> : undefined;
};

/** The file an image value names, at the version it was chosen at. Undefined while it is looked up, null when there is none to show. */
export function findSocialImage(scope: Scope, services: FieldControlServices, value: () => JsonValue | undefined): ReadonlySignal<SocialImage | null | undefined> {
  const wanted = memo(() => imageUse(value())?.asset);
  const changes = signal(0);
  const found = signal<SocialImage | null | undefined>(wanted.value ? undefined : null);
  scope.onActivate(() => subscribePersistenceChanges((database) => { if (database === "assets") changes.value += 1; }));
  scope.effect(() => {
    const ref = wanted.value;
    void changes.value;
    if (!ref) { found.value = null; return undefined; }
    let current = true;
    const answer = (next: SocialImage | null) => { if (current) found.value = next; };
    void services.assetAssets(ref).then((files) => {
      const file = files.find((item) => item.providerId === ref.providerId && item.assetId === ref.assetId && item.state !== "trash" && (!ref.versionId || item.versionId === ref.versionId));
      answer(file ? { name: file.fileName, url: file.url } : null);
    }, () => answer(null));
    return () => { current = false; };
  });
  return found;
}
