import type { ComponentCatalog } from "../../model/types";
import { planLinkedJsxModules, type LinkedJsxModuleBatchPlan } from "../../source/plan-linked-jsx";
import type { CompositionJsxProvider, FilesystemDerivedOutputRequest } from "./types";

/** Host code's own provider: it plans the modules of one request together and refuses a blocked one. */
export function createLinkedJsxProvider(manifest: ComponentCatalog): CompositionJsxProvider {
  const batches = new WeakMap<FilesystemDerivedOutputRequest, LinkedJsxModuleBatchPlan>();
  return (record, request) => {
    let batch = batches.get(request);
    if (batch === undefined) {
      batch = planLinkedJsxModules({
        manifest,
        records: request.records,
        sourceOutcomes: new Map(request.sourceOutcomes.map(({ id, outcome }) => [id, outcome])),
        moduleSpecifier: (id) => `./composition-${id}`,
      });
      batches.set(request, batch);
    }
    const planned = batch.byRecordId.get(record.id);
    if (planned?.status !== "generated") throw new Error(`Composition ${record.id} has blocked JSX: ${JSON.stringify(planned)}`);
    return planned.code;
  };
}
