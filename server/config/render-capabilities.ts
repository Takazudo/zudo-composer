export interface RenderCapabilities {
  version: 1;
  preview: "saved" | "overlay";
  occurrences: boolean;
  metadata: boolean;
}

export function parseRenderCapabilities(input: unknown): RenderCapabilities | undefined {
  if (input === undefined) return undefined;
  const path = "hostDocument.capabilities";
  if (!input || typeof input !== "object" || Array.isArray(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new Error(`${path} must be a plain object.`);
  }
  const keys = ["version", "preview", "occurrences", "metadata"];
  if (keys.some(key => !Object.hasOwn(input, key)) || Object.keys(input).some(key => !keys.includes(key))) {
    throw new Error(`${path} requires exactly version, preview, occurrences and metadata.`);
  }
  const { version, preview, occurrences, metadata } = input as Record<string, unknown>;
  if (version !== 1) throw new Error(`Unsupported ${path}.version.`);
  if (preview !== "saved" && preview !== "overlay") throw new Error(`Invalid ${path}.preview.`);
  if (typeof occurrences !== "boolean" || typeof metadata !== "boolean") {
    throw new Error(`${path}.occurrences and metadata must be booleans.`);
  }
  return { version, preview, occurrences, metadata };
}
