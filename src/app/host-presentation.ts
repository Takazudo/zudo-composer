import { domainProviderConfig } from "virtual:composer-domain-providers";
import { fileProviderConfig } from "virtual:composer-file-provider-config";
import type { MetadataBinding } from "./page-metadata";
import type { ComponentPresentation } from "./page-structure";
import type { EntryPresentation } from "./studio/entry-text";

/** How the host asks for its components, Entries and page fields to be named and matched. */
export interface HostPresentation {
  readonly components: ComponentPresentation;
  readonly entries: EntryPresentation;
  readonly pageMetadata: readonly MetadataBinding[];
  /** Content types that accept new Entries, with the most each may hold. */
  readonly createLimits: Readonly<Record<string, number>>;
}

const native = fileProviderConfig?.nativeEditing;
const declared = domainProviderConfig?.presentation;

export const hostPresentation: HostPresentation = {
  components: native?.componentPresentation ?? declared?.components ?? {},
  entries: native?.entryPresentation ?? declared?.entries ?? {},
  pageMetadata: domainProviderConfig?.pageMetadata ?? [],
  createLimits: domainProviderConfig?.createLimits ?? {},
};
