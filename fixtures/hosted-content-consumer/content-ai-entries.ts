// Type smoke for the advertised Content-AI imports, resolved through the installed package's exports.
import { CONTENT_AI_FIELD_KEYS, EditorialError, contentAiCandidateDigest, createContentAiService, createFakeContentAiProposer, createHostedContentEditorial,
  createMemoryContentAiProposalStore, runContentAiOperation } from "zudo-composer/hosted-content";
import type { ContentAiOperationHost, ContentAiProposalStore, ContentAiStatus, ContentAiWireOperation, ContentAiWireResult } from "zudo-composer/hosted-content";
import { createContentAiProvider, type ContentAiInference, type ContentAiProvider, type ContentAiProviderConfig } from "zudo-composer/hosted-content/node";

export const portable = { CONTENT_AI_FIELD_KEYS, EditorialError, contentAiCandidateDigest, createContentAiService, createFakeContentAiProposer, createHostedContentEditorial,
  createMemoryContentAiProposalStore, runContentAiOperation };
export const store: () => ContentAiProposalStore = createMemoryContentAiProposalStore;
export const operation: ContentAiWireOperation = "content-ai-status";
export async function host(provider: ContentAiProvider | null, service: ContentAiOperationHost["service"]): Promise<ContentAiWireResult> {
  const off: ContentAiInference = { state: "unavailable", code: "off", message: "off" };
  const status = async (): Promise<ContentAiStatus> => ({ configured: true, provider: provider?.label ?? "Off", canApply: true, inference: provider ? await provider.inference() : off });
  return runContentAiOperation({ status, service }, operation, {});
}
const config: ContentAiProviderConfig = { provider: "codex-cli", executable: "codex", model: "gpt-6-astra", effort: "medium", serviceTier: "default", timeoutMs: 60_000 };
export const provider: Promise<ContentAiProvider> = createContentAiProvider(config);

// @ts-expect-error Service-tier overrides belong only to Codex, not Claude.
export const invalidTier: ContentAiProviderConfig = { provider: "claude-cli", serviceTier: "default" };
