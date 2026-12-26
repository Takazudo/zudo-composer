import { retryAuthoringRead } from "./authoring-read-retry";

/** Every request to the server that keeps the project. */
export const authoringFetch: typeof fetch = (input, init) =>
  retryAuthoringRead(input, init, (signal) => globalThis.fetch(input, signal ? { ...init, signal } : init));
