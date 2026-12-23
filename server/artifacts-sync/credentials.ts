import type { TransportCredential } from "@takazudo/zudo-artifacts-store";
import type { TrustedComponentPack } from "@zudo-composer/component-contract";
import type { ResolvedComposerConfig } from "../config/config";
import { captureHost } from "../edit/inspect";
import { ArtifactsSyncError } from "./inventory";
import type { CredentialSource } from "./sync";

/**
 * Asks a token endpoint for a short-lived repository token:
 * `POST <url>` with `{ namespace, name, scope }`, answered by
 * `{ token, expiresAt }`. The loopback dev Worker fixture implements it with
 * the `ARTIFACTS` binding; a deployed one belongs to the host's operator.
 */
export function tokenEndpointCredentials(url: string, options: { fetch?: typeof fetch } = {}): CredentialSource {
  return {
    async issue(repository, scope) {
      const response = await (options.fetch ?? fetch)(url, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ namespace: repository.namespace, name: repository.name, scope }),
      });
      if (!response.ok) throw new ArtifactsSyncError("credential", `The token endpoint refused a ${scope} token (HTTP ${response.status}).`);
      const value = await response.json() as Partial<TransportCredential>;
      if (typeof value.token !== "string" || !value.token || typeof value.expiresAt !== "string" || Number.isNaN(Date.parse(value.expiresAt))) {
        throw new ArtifactsSyncError("credential", "The token endpoint answered without { token, expiresAt }.");
      }
      return { token: value.token, expiresAt: value.expiresAt };
    },
  };
}

/** A token supplied by the caller's environment; it is read, never stored. */
export function staticCredentials(token: string, expiresAt?: string): CredentialSource {
  return { issue: async () => ({ token, expiresAt: expiresAt ?? new Date(Date.now() + 10 * 60_000).toISOString() }) };
}

/** Credential source from `ZUDO_COMPOSER_SYNC_TOKEN_URL` or `ZUDO_COMPOSER_SYNC_TOKEN`. */
export function environmentCredentials(env: Record<string, string | undefined> = process.env): CredentialSource | undefined {
  if (env.ZUDO_COMPOSER_SYNC_TOKEN_URL) return tokenEndpointCredentials(env.ZUDO_COMPOSER_SYNC_TOKEN_URL);
  if (env.ZUDO_COMPOSER_SYNC_TOKEN) return staticCredentials(env.ZUDO_COMPOSER_SYNC_TOKEN, env.ZUDO_COMPOSER_SYNC_TOKEN_EXPIRES_AT);
  return undefined;
}

/** Validates staged data by opening every native store with Composer's readers. */
export function composerReaderValidator(pack: TrustedComponentPack): (staged: ResolvedComposerConfig) => Promise<void> {
  return async (staged) => {
    try { await captureHost({ config: staged, pack }); } catch (error) {
      throw new ArtifactsSyncError("integrity", `The remote checkpoint does not open as a ready Composer workspace: ${(error as Error).message}`, error);
    }
  };
}
