// Mount the actual Studio dialog over the same synthetic FAQ additions as the Teams review.
import "../../src/app/opening";
import { getScope, Show, signal } from "@takazudo/zfb/zudo-react";
import { initializeHostedEditorLocale } from "../../src/app/editor-locale";
import { createFrameState } from "../../src/app/frame/frame-state";
import type { ContentPublishing } from "../../src/app/provider-integration";
import { PublishDialog } from "../../src/app/studio/publish-dialog";
import { createSiteData } from "../../src/app/studio/site-data";
import { createStudioState } from "../../src/app/studio/studio-state";
import { createTypeOrder } from "../../src/app/studio/type-order";
import { createComposerComponentProvider } from "../../src/features/composer/component-provider";
import { mountOwned } from "../../src/runtime";
import { brochurePack, brochureSite } from "../../src/test/brochure-site";
import { bootstrapTheme, createThemeController } from "../../src/theme/theme";

const labels = initializeHostedEditorLocale(document.documentElement, navigator.language);
createThemeController(bootstrapTheme());
const project = brochureSite();
const provider = project.providers.content[0]!;
const { model, entries } = await (await fetch("/faq.json")).json();
provider.models = [...provider.models, model];
const published = structuredClone(project.providers.content);
provider.entries = [...provider.entries, ...entries];
const presentation = { components: {}, entries: {}, pageMetadata: [], createLimits: {} };
const { catalog, manifest } = createComposerComponentProvider(brochurePack);
const site = createSiteData({
  source: { getCurrentSiteProject: async () => ({ status: "ready", project }), subscribeChanges: () => () => {}, readPublishedContent: async () => published },
  catalog, manifest, presentation, draftScope: ({ id }) => id,
});
let calls = 0;
document.body.dataset.publishCalls = "0";
const publishing: ContentPublishing = {
  canPublish: true,
  plan: async () => ({ digest: "comparison", structureChanged: false, entries: provider.entries.filter(item => item.modelId === "faq").map(item => ({
    entry: { providerId: provider.id, modelId: item.modelId, recordId: item.id }, change: "added", fields: ["question", "answer"],
  })) }),
  apply: async () => { document.body.dataset.publishCalls = String(++calls); throw new Error("Comparison only"); },
};
function Comparison() {
  const scope = getScope();
  const studio = createStudioState({ scope, site, frame: createFrameState(scope, labels), location: signal("/content"),
    presentation, order: createTypeOrder(), store: () => undefined, publishing });
  scope.onCleanup(() => site.dispose());
  const open = signal(false);
  return <>
    <button id="review" on:click={() => { open.value = true; }}>Review changes</button>
    <Show when={open}>{() => <PublishDialog studio={studio} publishing={publishing} onClose={() => { open.value = false; }} />}</Show>
  </>;
}
mountOwned(Comparison, {}, { parent: document.querySelector("#app")!, name: "Comparison" });
site.start();
