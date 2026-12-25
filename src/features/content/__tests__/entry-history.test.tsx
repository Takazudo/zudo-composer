import { signal } from "@takazudo/zfb/zudo-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeSiteProjectRevision } from "../../../app/empty-site-project";
import { createProductionProviderIntegration } from "../../../app/provider-integration";
import type { ContentFieldDefinition } from "../../../content";
import { EditorialError, type ContentEditorialBoundary } from "../../../content/editorial";
import { createDemoWorkspaceProviders } from "../../../hosted-demo/workspaces";
import { fireEvent, render, screen, settle, waitFor, within } from "../../../test/render";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { activeComponentProvider } from "../../composer/active-pack";
import { EntryHistory } from "../entry-history";

const MODEL = "journal-articles";
const entry = { providerId: "content-filesystem", modelId: MODEL, recordId: "article-small-loops" };

let editorial: ContentEditorialBoundary;
let fields: readonly ContentFieldDefinition[];
let heading: string;
beforeEach(async () => {
  const { project } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
  const integration = createProductionProviderIntegration({
    project, sourceRevision: await computeSiteProjectRevision(project), assetProvider: null, createProviders: createDemoWorkspaceProviders(),
  });
  expect(await integration.initialization.initialize()).toEqual({ status: "ready" });
  ({ editorial } = integration.contentProvider.store as unknown as { editorial: ContentEditorialBoundary });
  fields = project.providers.content[0]!.models.find((model) => model.id === MODEL)!.document.fields;
  heading = fields.find((field) => field.key === "heading")!.id;
});

const save = async (text: string) => {
  const { expected } = await editorial.readEntry({ entry, perspective: "working" });
  await editorial.saveFields({ entry, expected, values: { [heading]: text }, clear: [], operationKey: `test-${text}` });
};
/** The history as the editor shows it: every save, a restored version too, makes it read the list again. */
function open(options: { blocked?: string; restoreRevision?: ContentEditorialBoundary["restoreRevision"] } = {}) {
  const refreshKey = signal(0);
  const onRestored = vi.fn(async () => { refreshKey.value += 1; });
  const { restoreRevision } = options;
  const boundary = restoreRevision ? new Proxy(editorial, { get: (target, name) => (name === "restoreRevision" ? restoreRevision : Reflect.get(target, name)) }) : editorial;
  render(<EntryHistory editorial={boundary} entry={entry} fields={fields} refreshKey={refreshKey} blocked={signal(options.blocked ?? null)} onRestored={onRestored} />);
  return { onRestored };
}
const rows = () => screen.queryAllByRole("listitem").flatMap((row) => within(row).queryByText(/^\d+$/u)?.textContent ?? []);

describe("EntryHistory", () => {
  it("says so while nothing was saved yet", async () => {
    open();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("No saved versions yet. The first save starts the history."));
    expect(rows()).toEqual([]);
  });

  it("compares a version with the values saved now", async () => {
    await save("Second heading");
    open();
    await waitFor(() => expect(rows()).toEqual(["2", "1"]));
    const [current, first] = screen.getAllByRole("listitem");
    expect(current).toHaveTextContent("Current");
    expect(within(current!).queryByRole("button")).toBeNull();
    fireEvent.click(within(first!).getByRole("button", { name: "Compare version 1" }));
    await waitFor(() => expect(within(first!).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Review in small loops", "Second heading"]));
    expect(within(first!).getByRole("rowheader")).toHaveTextContent("Heading");
    fireEvent.click(within(first!).getByRole("button", { name: "Compare version 1" }));
    await waitFor(() => expect(within(first!).queryByRole("table")).toBeNull());
  });

  it("restores a version as a new one, and still says so once the list was read again", async () => {
    await save("Second heading");
    const { onRestored } = open();
    fireEvent.click(await screen.findByRole("button", { name: "Restore version 1" }));
    await waitFor(() => expect(rows()).toEqual(["3", "2", "1"]));
    await settle();
    expect(onRestored).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent("Version 1 is restored as a new version.");
    expect((await editorial.readEntry({ entry, perspective: "working" })).values[heading]).toBe("Review in small loops");
  });

  it("names the fields that stop a version from being restored", async () => {
    await save("Second heading");
    open({ restoreRevision: () => Promise.reject(new EditorialError("restore-incompatible", "This version no longer fits.", [{ fieldId: heading, code: "invalid-value", message: "Needs a value." }])) });
    fireEvent.click(await screen.findByRole("button", { name: "Restore version 1" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This version no longer fits.Heading: Needs a value."));
    expect(rows()).toEqual(["2", "1"]);
  });

  it("offers no restore while the Entry has unsaved text", async () => {
    await save("Second heading");
    open({ blocked: "Save or cancel your changes first." });
    expect(await screen.findByRole("button", { name: "Restore version 1" })).toBeDisabled();
    expect(screen.getByText("Save or cancel your changes first.")).toBeVisible();
  });

  it("loads older versions on request", async () => {
    for (let version = 2; version <= 12; version += 1) await save(`Heading ${version}`);
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Show older versions" }));
    await waitFor(() => expect(rows()).toEqual(["12", "11", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1"]));
    expect(screen.queryByRole("button", { name: "Show older versions" })).toBeNull();
  });
});
