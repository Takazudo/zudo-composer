import { fileProviderConfig } from "virtual:composer-file-provider-config";
import { isSitePath, isWorkingPreviewPath } from "./routing";
/** Trusted serve-only configuration; deliberately independent of the authoring-route whitelist. */
/** How the host asks for its components to be named in outlines: a prop to read as the label, or transparent wrappers to skip. */
export const hostComponentPresentation = fileProviderConfig?.nativeEditing?.componentPresentation ?? {};
export const hostDocumentPreviewConfigured = fileProviderConfig?.nativeEditing?.hostDocument === true;
export const savedHostPreviewHref = "/composer?native=1";
export function hostPreviewBoundary(pathname: string, configured: boolean): "working" | "activated" | null {
  if (!configured) return null;
  return isSitePath(pathname) ? "activated" : isWorkingPreviewPath(pathname) ? "working" : null;
}
