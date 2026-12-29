import type { CodeDelivery, HostedTeamsEnv } from "./types";

// Private MAIL service-binding contract, owned by the host's mail Worker: only purpose-specific proofs add a purpose.
export const MAIL_CODE_URL = "https://mail.internal/code";
/** A non-2xx response carrying `X-Composer-Mail-Handoff: rejected` confirms the provider refused the message. */
export const MAIL_HANDOFF_HEADER = "X-Composer-Mail-Handoff";

/**
 * Hand one code to the MAIL binding. 2xx (without a contrary header) is `accepted`; a non-2xx with the rejection
 * header is `rejected`; anything else, including a thrown transport error, is `unconfirmed`. Never retried and never
 * logged: an unconfirmed handoff may still deliver.
 */
export async function deliverCode(env: Pick<HostedTeamsEnv, "MAIL" | "AUTH_ORIGIN">, email: string, code: string, purpose?: "google-link" | "password-set"): Promise<CodeDelivery> {
  try {
    const response = await env.MAIL.fetch(new Request(MAIL_CODE_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code, origin: env.AUTH_ORIGIN, purpose }),
    }));
    const handoff = response.headers.get(MAIL_HANDOFF_HEADER);
    await response.body?.cancel();
    if (response.ok && (handoff === null || handoff === "accepted")) return "accepted";
    return !response.ok && handoff === "rejected" ? "rejected" : "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}
