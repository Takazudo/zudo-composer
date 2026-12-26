/** What a person reads when a request got no answer of the editor's server. */
export function transportFailureMessage(cause: unknown): string {
  if (cause instanceof StrangeAnswerError) return cause.message;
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
