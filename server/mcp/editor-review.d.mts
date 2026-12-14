import type { IncomingMessage, ServerResponse } from "node:http";

export type ResolveEditor = (request: IncomingMessage, draftId: string) => Promise<{
  inspect(id: string): Promise<{ title: string; generation: number; stale: boolean; state: string; changes: unknown[]; images: unknown[] }>;
  decide(id: string, generation: number, decision: "accept" | "reject"): Promise<unknown>;
} | null>;
export function editorReview(resolveEditor: ResolveEditor): (req: IncomingMessage, res: ServerResponse, next: () => void) => Promise<void>;

export interface NativeProposalReview {
  /** Private proposal directory shared only with the local stdio grant. */
  directory: string;
  binding: { preset?: "project-authoring"; workspaceId: string; principal: string; grantId: string; permissionRevision: string };
  /** Synchronous check of the originating grant, including expiry and revocation. */
  current(): boolean;
  /** Independent authenticated editor allowed to inspect this exact proposal. */
  editor(request: IncomingMessage, draftId: string): Promise<string | null>;
  /** Only these paths may be identified in field usage. Defaults to none. */
  reviewPaths?(actor: string, draftId: string): readonly string[];
  reviewMetadata?(actor: string, draftId: string, path: string): import("zudo-composer/authoring").SavedReadPolicy["pages"][number]["metadata"];
  /** Independent exact managed-version access for project authoring. */
  permitsVersion?(actor: string, draftId: string, asset: { providerId: string; assetId: string; versionId: string }): boolean;
  /** Required for review of any staged version. */
  permitsImage?(actor: string, draftId: string, asset: { providerId: string; assetId: string; versionId: string }): boolean;
  permits: import("zudo-composer/authoring").ReviewedSourceHost["permits"];
}
export function nativeEditorReview(options: NativeProposalReview, run: <T>(operation: (source: import("zudo-composer/authoring").SourceContentHost) => Promise<T>) => Promise<T>): ResolveEditor;
