// The provider set the Composer app runs on in hosted mode. Content is the only thing a member edits, so it is the
// only domain that leaves the browser: the app's own Content file-provider store talks to the hosted authoring
// server's provider route, where the workspace lives in D1. Compositions, Mapping and Sitemap are the site's code,
// so they are opened in this tab from the bundled project exactly as the hosted demo opens them.
import type { WorkspaceProviderSet } from "../../app/provider-integration";
import { CONTENT_PROVIDERS, summarizeContentModel, type ContentInitializationOutcome, type ContentSeed } from "../../content/library";
import { FileProviderContentStore } from "../../content/storage/file-provider/store";
import { createInTabWorkspaceProviders } from "./workspace/workspaces";
import {
  FILE_PROVIDER_CAPABILITY_HEADER,
  FILE_PROVIDER_MAX_BODY_BYTES,
  FILE_PROVIDER_OPERATION_HEADER,
  FILE_PROVIDER_WORKSPACE_HEADER,
} from "../../shared/file-provider/protocol";

export interface HostedProviderOptions {
  /** The hosted authoring server's base path, for example `/projects/pinsel/api/authoring`. */
  authoringBase: string;
  /** The server's `providers.workspaceId`. */
  workspaceId: string;
  /** Shown where the app names where Content is saved. */
  label?: string;
  fetchImpl?: typeof fetch;
}

/** The Content workspace was seeded on the server from published Content; the app's creation seed is not applied. */
class HostedContentStore extends FileProviderContentStore {
  override async seed(seed: ContentSeed): Promise<void> {
    void seed;
  }

  /** The server checks every record it reads, so a workspace that can be read is ready; only one that cannot is asked why. */
  override async initialize(): Promise<ContentInitializationOutcome> {
    try {
      const snapshot = await this.readAll();
      return { status: "ready", models: snapshot.models.map(summarizeContentModel), snapshot };
    } catch {
      return super.initialize();
    }
  }
}

export function hostedProviderConfig(authoringBase: string, domain: "content" | "mapping" | "sitemapper") {
  return {
    endpoint: `${authoringBase.replace(/\/+$/, "")}/providers/${domain}`,
    // The host's session authorizes each request; the dev server's capability token has no meaning here.
    capability: "session",
    capabilityHeader: FILE_PROVIDER_CAPABILITY_HEADER,
    operationHeader: FILE_PROVIDER_OPERATION_HEADER,
    workspaceHeader: FILE_PROVIDER_WORKSPACE_HEADER,
    maxBodyBytes: FILE_PROVIDER_MAX_BODY_BYTES,
  };
}

export function createHostedWorkspaceProviders(options: HostedProviderOptions): (workspace: () => string) => WorkspaceProviderSet {
  const local = createInTabWorkspaceProviders();
  return (workspace) => {
    const set = local(workspace);
    const store = new HostedContentStore({
      config: hostedProviderConfig(options.authoringBase, "content"),
      workspace: () => options.workspaceId,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
    const initialize = () => store.initialize();
    return {
      ...set,
      content: {
        descriptor: { ...CONTENT_PROVIDERS.filesystem, label: options.label ?? "CMS workspace" },
        store,
        initialization: { initialize, retry: initialize, startFresh: initialize },
      },
    } as WorkspaceProviderSet;
  };
}
