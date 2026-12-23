import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { SiteProject } from "../../../src/site-project/model/types";
import { openSiteProjectSource, sourceCreationLimits } from "../source-host";

const project = (host: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../packages/${host}/site-project.json`), "utf8")) as SiteProject;

describe("SiteProject source binding", () => {
  it("allows blank drafts only for collections every Mapping lists unconditioned, up to the smallest limit", () => {
    const limits = sourceCreationLimits(project("demo-webshop"));
    expect(Object.keys(limits).length).toBeGreaterThan(0);
    const webshop = project("demo-webshop");
    for (const [modelId, limit] of Object.entries(limits)) {
      const uses = webshop.providers.mappings.flatMap(row => row.records).filter(record => record.document.contentModel.recordId === modelId);
      expect(uses.length, modelId).toBeGreaterThan(0);
      for (const { document: { mode } } of uses) {
        expect(mode.kind).toBe("collection");
        if (mode.kind === "collection") expect(mode.query.limit).toBeGreaterThanOrEqual(limit);
      }
    }
    expect(sourceCreationLimits({ ...webshop, providers: { ...webshop.providers, content: [] } })).toEqual({});
  });

  it("refuses a host without source authority and a renderer", async () => {
    await expect(openSiteProjectSource({ composerConfig: { authoringAuthority: undefined } as never, pack: {} as never, packIdentity: {} as never }))
      .rejects.toThrow(/authoringAuthority: "source"/);
  });
});
