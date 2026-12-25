import type { ContentFieldDefinition } from "../../../../content";
import type { SiteProject } from "../../../../site-project/model/types";
import { brochureSite } from "../../../../test/brochure-site";

export const PROVIDER = "asset-files";
export const VERSION = "a".repeat(64);

export const picture = (assetId: string, versionId = VERSION) => ({ kind: "image" as const, asset: { providerId: PROVIDER, assetId, versionId }, alt: "", decorative: false, caption: "" });
const field = (id: string, more: object) => ({ id, key: id, label: id[0]!.toUpperCase() + id.slice(1), required: false, ...more }) as unknown as ContentFieldDefinition;

/** The brochure whose courses have a cover, a gallery, a handout and teachers with portraits. */
export function brochureWithFiles(): SiteProject {
  const project = structuredClone(brochureSite());
  const { models, entries } = project.providers.content[0]!;
  const fields = models.find(({ id }) => id === "course")!.document.fields as ContentFieldDefinition[];
  fields.push(
    field("cover", { kind: "asset-use", use: "image" }), field("gallery", { kind: "list", item: { kind: "asset-use", use: "image" } }), field("handout", { kind: "asset-use", use: "download" }),
    field("teachers", { kind: "list", item: { kind: "object", fields: [field("name", { kind: "text" }), field("portrait", { kind: "asset-use", use: "image" })] } }),
  );
  Object.assign(entries.find(({ id }) => id === "course-1")!.values, { cover: picture("mug"), gallery: [picture("pen")], teachers: [{ name: "Ada" }, { name: "Ben", portrait: picture("ben") }] });
  return project;
}
