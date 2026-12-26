const COORDINATION_CODES = new Set(["authoring-busy", "stale-browser", "browser-dirty", "browser-unavailable"]);

const codeOf = (cause: unknown): unknown => (cause && typeof cause === "object" && "code" in cause ? cause.code : undefined);

/** What a person reads when a request got no answer of the editor's server. */
export function transportFailureMessage(cause: unknown): string {
  if (cause instanceof StrangeAnswerError) return cause.message;
  const code = codeOf(cause);
  if (typeof code === "string" && COORDINATION_CODES.has(code)) {
    return code === "stale-browser"
      ? "The editor's server restarted. Reload this page; what you typed is kept."
      : "Another tab is still at work. Try again in a moment; what you typed is kept.";
  }
  // Only a CMS serves a built editor; every other one runs beside the host's dev server.
  return import.meta.env?.PROD
    ? "The CMS does not answer. Check your connection, then try again."
    : "The editor's server does not answer. Check that it is still running, then try again.";
}

/** The same for an answer that is not one of the server's own, such as a CMS asking for a new sign-in. */
export function strangeAnswerMessage(status: number): string {
  if (status === 401) return "You are signed out. Sign in again in another tab, then try again; what you typed is kept.";
  if (status === 403) return "This account cannot edit here.";
  return "The server's answer could not be read. Reload this page, then try again.";
}

export class StrangeAnswerError extends Error {
  constructor(readonly status: number, options?: ErrorOptions) {
    super(strangeAnswerMessage(status), options);
    this.name = "StrangeAnswerError";
  }
}

const WAIT_CODES = new Set(["authoring-busy", "browser-dirty"]);

/** True when any error in the cause chain is a coordination wait, not a real failure. */
export function isCoordinationBusy(error: unknown): boolean {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 8; current = (current as { cause?: unknown }).cause, depth++) {
    const code = codeOf(current);
    if (typeof code === "string" && WAIT_CODES.has(code)) return true;
  }
  return false;
}
