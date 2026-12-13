// The one module a host's `zudo-composer.config.ts` imports.
//
// It is plain JavaScript, and it is the whole `zudo-composer/config` runtime,
// because a host config is evaluated in contexts where the rest of the package
// is not loadable: Node externalizes bare imports out of `node_modules` and
// then refuses to strip types, so a `.ts` entry here would fail. The
// capability check is also dependency-free.

// Typed by the `define.d.mts` sidecar, which is what both this repository and a
// host resolve; there is no second declaration of the signature here.
export function defineComposerConfig(config) {
  return config;
}

/** Check a declaration only. A renderer invocation must still prove the requested revision. */
export function checkRenderCapability(hostDocument, capability) {
  if (!hostDocument) return { status: "unavailable", reason: "missing-renderer" };
  const declared = hostDocument.capabilities;
  if (!declared) return { status: "unavailable", reason: "undeclared" };
  if (declared.version !== 1) return { status: "unavailable", reason: "unsupported-version" };
  const supported = capability === "overlay"
    ? declared.preview === "overlay"
    : (capability === "occurrences" || capability === "metadata") && declared[capability] === true;
  return supported ? { status: "declared" } : { status: "unavailable", reason: "unsupported-capability" };
}
