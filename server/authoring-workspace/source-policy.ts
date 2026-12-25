import { createHash } from "node:crypto";
import type { JsonValue, TrustedComponentPack } from "@zudo-composer/component-contract";
import { isJsonSafe } from "../../src/shared";
import type { SitemapNode } from "../../src/sitemapper/model/types";
import { canonicalizeSiteProject, canonicalStringifyJson } from "../../src/site-project/model/canonical";
import { SITE_PROJECT_SCHEMA_VERSION, type SiteProject } from "../../src/site-project/model/types";
import { validateSiteProject } from "../../src/site-project/model/validation";
import { validateSnapshot, type AuthoringWorkspaceState, type CompileAuthoringWorkspaceSnapshotOptions } from "./capture";

export interface SourceStructurePolicy {
  version: 1;
  workspaceId: string;
  project: SiteProject;
  templatePolicy: JsonValue;
}

export type SourceComparison =
  | { status: "blocked"; reason: "recovery" | "unsupported-version" | "invalid-source" | "invalid-capture" | "wrong-workspace" }
  | { status: "drift" | "equivalent" | "content-only"; fingerprint: string; changed: string[] };

function hash(value: unknown) {
  return createHash("sha256").update(canonicalStringifyJson(value as JsonValue)).digest("hex");
}

type RecordSource = { id: string; document: unknown };
function projection(project: SiteProject) {
  const { providers, ...identity } = canonicalizeSiteProject(project);
  const parts = new Map<string, string>([["project", hash(identity)]]);
  function add(domain: string, providerId: string, records: RecordSource[]) {
    const prefix = domain + "/" + encodeURIComponent(providerId);
    parts.set(prefix, hash(providerId));
    for (const record of records) parts.set(prefix + "/" + encodeURIComponent(record.id), hash(record.document));
  }
  for (const domain of ["compositions", "mappings", "sitemaps"] as const) {
    for (const provider of providers[domain]) add(domain, provider.id, provider.records);
  }
  for (const provider of providers.content) {
    add("models", provider.id, provider.models);
    for (const model of provider.models) {
      for (const field of model.document.fields) {
        parts.set(["fields", provider.id, model.id, field.id].map(encodeURIComponent).join("/"), hash(field));
      }
    }
  }
  for (const provider of providers.sitemaps) {
    for (const record of provider.records) {
      const visit = (nodes: SitemapNode[], ancestors: string[]) => {
        for (const [index, { children, ...page }] of nodes.entries()) {
          parts.set(["pages", provider.id, record.id, ...ancestors, page.id].map(encodeURIComponent).join("/"), hash({ index, page }));
          visit(children, [...ancestors, page.id]);
        }
      };
      visit(record.document.root, []);
    }
  }
  // Storage assigns generations on seed and save. They fence writes separately
  // from the semantic comparison and are never copied back from source.
  const content = providers.content.map(({ id, entries }) => ({
    id, entries: entries.map(({ schemaVersion, id, modelId, values, lifecycle }) => ({ schemaVersion, id, modelId, values, lifecycle })),
  }));
  return { parts, content: hash(content) };
}

function valid(project: SiteProject, pack: TrustedComponentPack) {
  return validateSiteProject(project, { componentPack: pack.manifest }).ok;
}

interface SourceComparisonOptions<State extends AuthoringWorkspaceState> {
  policy: SourceStructurePolicy;
  recovery: "clear" | "pending" | "unknown";
  pack: TrustedComponentPack;
  snapshot: State;
}

/** Offline diagnostics only. The caller must obtain recovery state from its journal owner. */
export function compareSourceStructure(options: CompileAuthoringWorkspaceSnapshotOptions & {
  policy: SourceStructurePolicy;
  recovery: "clear" | "pending" | "unknown";
}): SourceComparison {
  return compareStructure(options, () => {
    validateSnapshot(options.snapshot, options);
    return valid(options.snapshot.project, options.pack);
  });
}

/** The same comparison for a state this operation captured itself, which that capture already validated. */
export function compareCapturedStructure(options: SourceComparisonOptions<AuthoringWorkspaceState>): SourceComparison {
  return compareStructure(options, () => true);
}

function compareStructure<State extends AuthoringWorkspaceState>(options: SourceComparisonOptions<State>, isValidCapture: () => boolean): SourceComparison {
  const { policy, snapshot, pack } = options;
  if (options.recovery !== "clear") return { status: "blocked", reason: "recovery" };
  if (!policy?.project) return { status: "blocked", reason: "invalid-source" };
  if (!snapshot?.project) return { status: "blocked", reason: "invalid-capture" };
  if (policy.version !== 1 || snapshot.schemaVersion !== 1 || policy.project.schemaVersion !== SITE_PROJECT_SCHEMA_VERSION
    || snapshot.project.schemaVersion !== SITE_PROJECT_SCHEMA_VERSION) return { status: "blocked", reason: "unsupported-version" };
  if (snapshot.workspaceId !== policy.workspaceId) return { status: "blocked", reason: "wrong-workspace" };
  try {
    if (!isValidCapture()) return { status: "blocked", reason: "invalid-capture" };
  } catch { return { status: "blocked", reason: "invalid-capture" }; }
  if (!isJsonSafe(policy.templatePolicy) || !valid(policy.project, pack)) return { status: "blocked", reason: "invalid-source" };
  const source = projection(policy.project);
  const saved = projection(snapshot.project);
  const changed = [...new Set([...source.parts.keys(), ...saved.parts.keys()])]
    .filter(key => source.parts.get(key) !== saved.parts.get(key)).sort();
  const fingerprint = hash({
    version: policy.version, workspaceId: policy.workspaceId, structure: Object.fromEntries(source.parts),
    componentPack: snapshot.componentPack, renderer: snapshot.renderer, templatePolicy: policy.templatePolicy,
  });
  return { status: changed.length ? "drift" : source.content === saved.content ? "equivalent" : "content-only", fingerprint, changed };
}
