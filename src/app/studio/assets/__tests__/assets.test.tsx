import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../../components/overlay/__tests__/overlay-test-environment";
import { App } from "../../../../App";
import type { AssetSnapshot, SiteFile } from "../../../../assets";
import type { AssetFileProvider, AssetFileProviderStore } from "../../../../assets/storage/file-provider";
import type { ContentStore } from "../../../../content/library";
import { activeComponentProvider } from "../../../../features/composer/active-pack";
import { createDemoAsset } from "../../../../hosted-demo/assets";
import { createDemoWorkspaceProviders } from "../../../../hosted-demo/workspaces";
import type { SiteProject } from "../../../../site-project/model/types";
import { cleanup, fireEvent, render, screen, settle, waitFor, within } from "../../../../test/render";
import { SAMPLE_ASSETS_STORE_ROOT } from "../../../../test/sample-asset-lock";
import { loadSampleSiteProject } from "../../../../test/site-project-fixture";
import { computeSiteProjectRevision } from "../../../empty-site-project";
import { createProductionProviderIntegration } from "../../../provider-integration";

const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const png = (name: string, ...more: number[]) => new File([Uint8Array.from([...PNG, ...more, name.length])], name, { type: "image/png" });
const csv = (name: string, text = "a,b\n1,2\n") => new File([text], name, { type: "text/csv" });

interface Opened {
  readonly at?: string;
  /** Whether the window has room for one pane only. */
  readonly phone?: boolean;
  readonly change?: (project: SiteProject) => void;
  readonly provider?: (provider: AssetFileProvider) => AssetFileProvider | null;
}

/** The whole editor over Sample Studio and its real files, all of it held in memory. */
async function openAssets({ at = "/assets", phone = false, change, provider: adapt = (provider) => provider }: Opened = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query.includes("max-width"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.history.replaceState(null, "", at);
  const project = loadSampleSiteProject({ componentPack: activeComponentProvider.manifest });
  change?.(project);
  const snapshot = JSON.parse(await readFile(join(SAMPLE_ASSETS_STORE_ROOT, "catalog.json"), "utf8")) as AssetSnapshot;
  const versions = snapshot.records.flatMap(({ document }) => document.versions);
  const bytes = Object.fromEntries(await Promise.all(versions.map(async ({ checksum, url }) => [checksum, new Uint8Array(await readFile(join(SAMPLE_ASSETS_STORE_ROOT, "versions", basename(url))))] as const)));
  const { provider } = await createDemoAsset({ snapshot, bytes });
  const { store } = provider;
  const integration = createProductionProviderIntegration({
    project, sourceRevision: await computeSiteProjectRevision(project), createProviders: createDemoWorkspaceProviders(), assetProvider: adapt(provider), publishedContent: async () => project.providers.content,
  });
  expect(await integration.initialization.initialize()).toEqual({ status: "ready" });
  render(<App integration={integration} hostedDemo />);
  await waitFor(() => { expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Assets"); expect(document.body).not.toHaveTextContent(/Reading the library|Looking for the places/); });
  return { integration, store, project };
}

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  URL.createObjectURL = (blob) => `blob:${(blob as Blob).size}`;
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => { cleanup(); window.localStorage.clear(); window.history.replaceState(null, "", "/"); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const files = () => screen.getByRole("region", { name: "Files" });
const details = () => within(screen.getByRole("region", { name: "Asset details" }));
const rail = () => within(screen.getByRole("navigation", { name: "Files" }));
const tiles = () => [...files().querySelectorAll<HTMLElement>(".cms-asset-tile")].map((tile) => tile.title);
const tile = (name: string) => within(files()).getByTitle(name);
const selected = () => [...files().querySelectorAll<HTMLElement>('.cms-asset-tile[aria-pressed="true"]')].map(({ title }) => title);
const list = () => files().querySelector("h2")!.textContent;
const toast = () => document.querySelector(".cms-toast")?.textContent ?? "";
const button = (name: string | RegExp, within_ = screen as Pick<typeof screen, "getByRole">) => within_.getByRole("button", { name });
const press = async (name: string | RegExp, scope?: Pick<typeof screen, "getByRole">) => { fireEvent.click(button(name, scope)); await settle(); };
const openList = (name: string | RegExp) => press(name, rail());
const dialog = () => within(screen.getByRole("dialog"));
const type = async (label: string, value: string, scope: Pick<typeof screen, "getByLabelText"> = screen) => { fireEvent.input(scope.getByLabelText(label), { target: { value } }); await settle(); };
const pick = async (label: string, option: string, scope: Pick<typeof screen, "getByRole"> = screen) => {
  const select = scope.getByRole<HTMLSelectElement>("combobox", { name: label });
  fireEvent.change(select, { target: { value: [...select.options].find(({ text }) => text.trim() === option)!.value } });
  await settle();
};
const choose = async (label: "Upload files" | "Replacement file", ...chosen: File[]) => {
  const input = screen.getByLabelText(label);
  Object.defineProperty(input, "files", { value: chosen, configurable: true });
  fireEvent.change(input);
  await settle();
};
const uses = () => details().queryAllByRole("link").map((link) => link.textContent);

describe("the library", () => {
  it("lists every file with how often it is used, and shows the one that was chosen", async () => {
    await openAssets();
    expect(document.querySelector(".cms-titlebar")).toHaveTextContent("5 files");
    expect(tile("journal-map.webp")).toHaveTextContent("3 uses");
    expect(tiles()).toEqual(["journal-map.webp", "journal-question.webp", "studio-review.webp", "studio-wall.webp", "studio-workbench.webp"]);
    expect(tile("studio-review.webp")).toHaveTextContent("Unused");
    expect(selected()).toEqual(["journal-map.webp"]);
    expect(uses()).toEqual(["Review in small loopsBody · /journal/review-in-small-loops", "Map the moving partsBody · /journal/map-the-moving-parts", "Map the moving partsSocial image · Journal articles"]);
    fireEvent.click(tile("studio-workbench.webp")); await settle();
    expect(window.location.search).toMatch(/^\?provider=asset-files&asset=/);
    expect(details().getByRole("heading", { name: "studio-workbench.webp" })).toBeInTheDocument();
  });

  it("narrows the list, says when nothing is left and goes back to all of it", async () => {
    await openAssets();
    await openList(/^In use/);
    expect(list()).toBe("In use");
    expect(tiles()).not.toContain("studio-review.webp");
    await openList(/^Unused/);
    expect(tiles()).toEqual(["studio-review.webp"]);
    await openList(/^All assets/);
    await type("Search assets", "white wall");
    expect(tiles()).toEqual(["studio-wall.webp"]);
    expect(selected()).toEqual(["studio-wall.webp"]);
    await press("Files", within(files()));
    expect(files()).toHaveTextContent("No matching assets");
    await press("Clear filters");
    expect(tiles()).toHaveLength(5);
    await pick("Sort assets", "File size");
    expect(tiles()[0]).toBe("studio-review.webp");
  });

  it("remembers the chosen look of the list", async () => {
    await openAssets();
    expect(button("Grid view")).toHaveAttribute("aria-pressed", "true");
    await press("List view");
    expect(document.querySelector(".cms-media-files--list")).not.toBeNull();
    cleanup();
    await openAssets();
    expect(button("List view")).toHaveAttribute("aria-pressed", "true");
  });

  it("follows a link to a file and says when that file is gone", async () => {
    const { store } = await openAssets();
    const [first] = await store.list();
    cleanup();
    await openAssets({ at: `/assets?provider=asset-files&asset=${first!.id}` });
    await waitFor(() => expect(selected()).toEqual([first!.fileName]));
    cleanup();
    await openAssets({ at: "/assets?provider=asset-files&asset=gone" });
    await waitFor(() => expect(toast()).toBe("This file does not exist any more."));
    expect(window.location.search).toBe("");
  });

  it("shows the list or the file where there is room for one, and the focus goes along", async () => {
    await openAssets({ phone: true });
    const view = document.querySelector(".cms-asset-view")!;
    expect(view).not.toHaveClass("cms-asset-view--inspect");
    fireEvent.click(tile("studio-wall.webp")); await settle();
    expect(view).toHaveClass("cms-asset-view--inspect");
    await waitFor(() => expect(button("Back to assets")).toHaveFocus());
    await press("Back to assets");
    await waitFor(() => expect(tile("studio-wall.webp")).toHaveFocus());
    expect(view).not.toHaveClass("cms-asset-view--inspect");
  });
});

describe("adding files", () => {
  it("saves them one after another and opens the folder they went to", async () => {
    const { store } = await openAssets();
    await type("Search assets", "wall");
    await choose("Upload files", png("mug.png"), csv("prices.csv"));
    await waitFor(() => expect(toast()).toBe("2 files added"));
    expect(list()).toBe("Unfiled");
    expect(selected()).toEqual(["prices.csv"]);
    expect(tiles()).toHaveLength(7);
    expect(details().getByText(/^CSV · /)).toBeInTheDocument();
    expect((await store.list()).map(({ fileName }) => fileName)).toEqual(expect.arrayContaining(["mug.png", "prices.csv"]));
  });

  it("puts them into the open folder, also when they are dropped or pasted", async () => {
    const { store } = await openAssets();
    const folder = await store.createFolder({ name: "Photos", parentId: null }, await store.mutationToken());
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(rail().getByRole("button", { name: /^Photos/ })).toBeInTheDocument());
    await openList(/^Photos/);
    const send = (type: "dragover" | "drop" | "paste", file: File) => {
      const transfer = { types: ["Files"], files: [file], items: [], dropEffect: "none" };
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), type === "paste" ? { clipboardData: transfer } : { dataTransfer: transfer });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(send("dragover", png("a.png"))).toBe(true); await settle();
    expect(files()).toHaveClass("cms-media--receiving");
    expect(send("drop", png("dropped.png"))).toBe(true);
    await waitFor(() => expect(tiles()).toEqual(["dropped.png"]));
    expect(files()).not.toHaveClass("cms-media--receiving");
    expect(send("paste", png("pasted one.png"))).toBe(true);
    await waitFor(() => expect(tiles()).toHaveLength(2));
    expect((await store.list({ folderId: folder.id })).map(({ fileName }) => fileName)).toEqual(expect.arrayContaining(["dropped.png", "pasted one.png"]));
  });

  it("says which file was refused and why, and keeps the others", async () => {
    await openAssets();
    await choose("Upload files", new File(["<h1>No</h1>"], "page.html", { type: "text/html" }), png("mug.png"));
    await waitFor(() => expect(tiles()).toContain("mug.png"));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("page.html: Unsupported file.");
    expect(within(alert).queryByRole("button", { name: "Try again" })).toBeNull();
    await press("Dismiss", within(alert));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers to repeat an upload that did not arrive", async () => {
    let broken = true;
    const { store } = await openAssets({ provider: (provider) => ({ ...provider, store: new Proxy(provider.store, { get: (target, key) => (key === "upload" && broken
      ? async () => { throw Object.assign(new Error("offline"), { name: "AssetPersistenceError", code: "unavailable" }); }
      : Reflect.get(target, key) as unknown) }) }) });
    await choose("Upload files", png("mug.png"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/^mug\.png: /);
    broken = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(selected()).toEqual(["mug.png"]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect((await store.list()).filter(({ fileName }) => fileName === "mug.png")).toHaveLength(1);
  });

  it("leaves the author where they are when they went on meanwhile", async () => {
    let go!: () => void;
    const wait = new Promise<void>((resolve) => { go = resolve; });
    await openAssets({ provider: (provider) => ({ ...provider, store: new Proxy(provider.store, { get: (target, key) => (key === "upload"
      ? async (...input: Parameters<AssetFileProviderStore["upload"]>) => { await wait; return target.upload(...input); }
      : Reflect.get(target, key) as unknown) }) }) });
    await choose("Upload files", png("mug.png"));
    expect(within(files()).getAllByRole("status").map(({ textContent }) => textContent)).toContain("Saving 1 of 1 file…");
    expect(button("Saving…")).toBeDisabled();
    await openList(/^In use/);
    go();
    await waitFor(() => expect(toast()).toBe("1 file added"));
    expect(list()).toBe("In use");
    expect(button("Upload")).toBeEnabled();
  });

  it("keeps the files that are being picked when an upload ends", async () => {
    const { store } = await openAssets();
    await choose("Upload files", png("mug.png"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select studio-wall.webp" })); await settle();
    await waitFor(() => expect(toast()).toBe("1 file added"));
    expect(selected()).toEqual(["studio-wall.webp"]);
    expect(await store.list()).toHaveLength(6);
  });
});

describe("changing files", () => {
  it("renames a file, notes something and moves it into a folder", async () => {
    const { store } = await openAssets();
    await press("New folder", rail());
    await type("Folder name", "Diagrams", dialog());
    await press("Create folder", dialog());
    await waitFor(() => expect(list()).toBe("Diagrams"));
    expect(files()).toHaveTextContent("No files here yet");
    await openList(/^All assets/);
    fireEvent.click(tile("journal-map.webp")); await settle();
    await press("Edit file details");
    await type("File name", "map.webp", dialog());
    await type("Internal note", "Drawn in the first week", dialog());
    await pick("Folder", "Diagrams", dialog());
    await press("Save details", dialog());
    await waitFor(() => expect(list()).toBe("Diagrams"));
    expect(selected()).toEqual(["map.webp"]);
    expect(details().getByText("Drawn in the first week")).toBeInTheDocument();
    const folder = (await store.snapshot()).folders[0]!;
    expect(await store.list({ folderId: folder.id })).toMatchObject([{ fileName: "map.webp", note: "Drawn in the first week" }]);
  });

  it("keeps the dialog open and says why a change was refused", async () => {
    await openAssets();
    await press("Edit file details");
    await type("File name", "a/b.webp", dialog());
    await press("Save details", dialog());
    expect(await dialog().findByRole("alert")).toHaveTextContent(/name/i);
    expect(dialog().getByLabelText("File name")).toHaveValue("a/b.webp");
    await press("Cancel", dialog());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tiles()).toContain("journal-map.webp");
  });
});

/** The versions an Entry's image field and the project's saved copy of it name. */
const pinned = (project: SiteProject, entry: string, field: string) => {
  const value = project.providers.content[0]!.entries.find(({ id }) => id === entry)!.values[field] as { asset: { versionId?: string } };
  return value.asset.versionId;
};
/** Another tab of this browser holds an article whose `field` is not saved yet. */
const typeElsewhere = (project: SiteProject, entry: string, field: string, value: unknown) => {
  const { values } = project.providers.content[0]!.entries.find(({ id }) => id === entry)!;
  const key = `zudo-composer:entry-draft:demo:${project.id}:content-filesystem/journal-articles/${entry}`;
  window.localStorage.setItem(key, JSON.stringify({ version: 1, base: values, values: { ...values, [field]: value }, updatedAt: "2026-12-25T00:00:00.000Z" }));
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: window.localStorage.getItem(key) }));
  return () => (JSON.parse(window.localStorage.getItem(key)!) as { values: Record<string, unknown> }).values[field];
};
const saved = async ({ integration }: Awaited<ReturnType<typeof openAssets>>) => {
  const read = await integration.getCurrentSiteProject();
  if (read.status !== "ready") throw read.error;
  return read.project;
};

describe("replacing a file", () => {
  const FIELD = "article-social-image-field";
  const MAP = "assets-73126e8e-0797-47b4-b609-d260e231f234";
  const pin = (versionId: string) => ({ kind: "image", asset: { providerId: "asset-files", assetId: MAP, versionId }, alt: "", decorative: true, caption: "" });

  it("asks first when the file is in use, and moves every place that shows the current version to the new one", async () => {
    const current = (await (await openAssets()).store.list()).find(({ id }) => id === MAP)!.versionId;
    cleanup();
    const opened = await openAssets({ change: ({ providers }) => {
      const { entries } = providers.content[0]!;
      for (const id of ["article-moving-parts", "article-small-loops"]) entries.find((entry) => entry.id === id)!.values[FIELD] = pin(current) as never;
    } });
    fireEvent.click(tile("journal-map.webp")); await settle();
    const input = screen.getByLabelText<HTMLInputElement>("Replacement file");
    const click = vi.spyOn(input, "click");
    await press("Replace", details());
    const question = within(screen.getByRole("alertdialog"));
    expect(question.getByRole("heading")).toHaveTextContent("Replace a shared image?");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("This changes 4 places. Older versions will remain available.");
    fireEvent.click(question.getByRole("button", { name: "Choose file" }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(input.accept).not.toContain("pdf");
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    await choose("Replacement file", png("new.png", 7));
    await waitFor(() => expect(toast()).toBe("New version saved"));
    const record = (await opened.store.snapshot()).records.find(({ id }) => id === MAP)!;
    expect(record.document.versions).toHaveLength(2);
    const project = await saved(opened);
    expect(record.document.currentVersionId).not.toBe(current);
    expect(["article-moving-parts", "article-small-loops"].map((id) => pinned(project, id, FIELD))).toEqual([record.document.currentVersionId, record.document.currentVersionId]);
    expect(details().getByRole("heading", { name: /^Versions/ })).toHaveTextContent("Versions 2");
    expect(details().getByText(/^Previous · /)).toBeInTheDocument();
    await waitFor(() => expect(uses().filter((text) => text!.includes("Version"))).toEqual([]));
  });

  it("changes text that is not saved yet without saving it, and leaves an older version where it was chosen", async () => {
    const old = "0".repeat(64);
    const opened = await openAssets({ change: ({ providers }) => { providers.content[0]!.entries.find(({ id }) => id === "article-small-loops")!.values[FIELD] = pin(old) as never; } });
    const current = (await opened.store.list()).find(({ id }) => id === MAP)!.versionId;
    const typed = typeElsewhere(await saved(opened), "article-first-question", FIELD, pin(current));
    await waitFor(() => expect(tile("journal-map.webp")).toHaveTextContent("5 uses"));
    fireEvent.click(tile("journal-map.webp")); await settle();
    await press("Replace", details());
    expect(screen.getByRole("alertdialog")).toHaveTextContent("This changes 4 places. 1 place keeps its own version.");
    await press("Choose file");
    await choose("Replacement file", png("new.png", 7));
    await waitFor(() => expect(toast()).toBe("New version saved"));
    const next = (await opened.store.list()).find(({ id }) => id === MAP)!.versionId;
    const after = await saved(opened);
    expect(pinned(after, "article-small-loops", FIELD)).toBe(old);
    expect(pinned(after, "article-first-question", FIELD)).toBeUndefined();
    expect(typed()).toEqual(pin(next));
  });

  it("takes nothing but an image for an image that is in use", async () => {
    const { store } = await openAssets();
    await press("Replace", details());
    await press("Choose file");
    await choose("Replacement file", csv("prices.csv"));
    expect(await screen.findByRole("alert")).toHaveTextContent("This image is in use. Choose another image:");
    expect((await store.snapshot()).records.every(({ document }) => document.versions.length === 1)).toBe(true);
    fireEvent.click(tile("studio-review.webp")); await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    await press("Replace", details());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await choose("Replacement file", csv("prices.csv"));
    await waitFor(() => expect(toast()).toBe("New version saved"));
    expect(details().getByText(/^CSV · /)).toBeInTheDocument();
  });
});

describe("the Trash", () => {
  it("takes a file nothing uses, and gives it back", async () => {
    const { store } = await openAssets();
    expect(button("Move to Trash", details())).toBeDisabled();
    fireEvent.click(tile("studio-review.webp")); await settle();
    await press("Move to Trash", details());
    expect(screen.getByRole("alertdialog")).toHaveTextContent("The file and earlier versions can be restored.");
    await press("Move to Trash", within(screen.getByRole("alertdialog")));
    await waitFor(() => expect(toast()).toBe("Moved to Trash"));
    expect([list(), ...tiles()]).toEqual(["Trash", "studio-review.webp"]);
    expect((await store.list({ state: "trash" })).map(({ fileName }) => fileName)).toEqual(["studio-review.webp"]);
    expect(details().queryByRole("button", { name: "Replace" })).toBeNull();
    await press("Restore", details());
    await waitFor(() => expect(toast()).toBe("File restored"));
    expect([list(), ...selected()]).toEqual(["All assets", "studio-review.webp"]);
    await openList(/^Trash/);
    expect(files()).toHaveTextContent("Trash is empty");
  });

  it("does not offer to take a file that an unsaved text names", async () => {
    const opened = await openAssets();
    fireEvent.click(tile("studio-review.webp")); await settle();
    expect(button("Move to Trash", details())).toBeEnabled();
    const { id } = (await opened.store.list()).find(({ fileName }) => fileName === "studio-review.webp")!;
    typeElsewhere(await saved(opened), "article-first-question", "article-body-field", `![Notes](/uploaded-assets/asset-${id})`);
    await waitFor(() => expect(tile("studio-review.webp")).toHaveTextContent("1 use"));
    expect(button("Move to Trash", details())).toBeDisabled();
  });

  it("does not take a file that came into use while the question was open", async () => {
    const { store, integration } = await openAssets();
    fireEvent.click(tile("studio-review.webp")); await settle();
    await press("Move to Trash", details());
    const { id } = (await store.list()).find(({ fileName }) => fileName === "studio-review.webp")!;
    const content = integration.contentProvider.store as unknown as ContentStore;
    const { entries, mutationToken } = await content.readAll();
    const entry = entries.find((candidate) => candidate.id === "article-first-question")!;
    await content.transact({ expectedMutationToken: mutationToken, operations: [{ kind: "put-entry", record: { ...entry, values: { ...entry.values, "article-body-field": `![Notes](/uploaded-assets/asset-${id})` } } }] });
    await press("Move to Trash", within(screen.getByRole("alertdialog")));
    expect(await within(screen.getByRole("alertdialog")).findByRole("alert")).toHaveTextContent("Saved content still uses this file.");
    expect(await store.list({ state: "trash" })).toEqual([]);
  });
});

describe("folders", () => {
  const folders = () => rail().getAllByRole("button").map(({ textContent, parentElement }) => `${parentElement!.style.paddingLeft ? "> " : ""}${textContent}`).slice(6);
  const create = async (name: string, inside?: string) => {
    await press("New folder", rail());
    await type("Folder name", name, dialog());
    if (inside) await pick("Inside", inside, dialog());
    await press("Create folder", dialog());
    await waitFor(() => expect(list()).toBe(name));
  };

  it("hold folders, and can be renamed, moved and put in order", async () => {
    await openAssets();
    await create("Photos"); await create("Plans"); await create("Close-ups", "Photos");
    expect(folders()).toEqual(["Photos0", "> Close-ups0", "Plans0"]);
    await openList(/^Plans/);
    await press("Folder actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" })); await settle();
    await type("Folder name", "Drawings", dialog());
    await pick("Position", "First", dialog());
    await press("Save folder", dialog());
    await waitFor(() => expect(folders()).toEqual(["Drawings0", "Photos0", "> Close-ups0"]));
    expect(list()).toBe("Drawings");
    await openList(/^Close-ups/);
    await press("Folder actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" })); await settle();
    expect([...dialog().getByRole<HTMLSelectElement>("combobox", { name: "Inside" }).options].map(({ text }) => text.trim())).toEqual(["No other folder", "Drawings", "Photos"]);
    await pick("Inside", "Drawings", dialog());
    await press("Save folder", dialog());
    await waitFor(() => expect(folders()).toEqual(["Drawings0", "> Close-ups0", "Photos0"]));
  });

  it("refuse a name that is taken, and go to the Trash only when they are empty", async () => {
    await openAssets();
    await create("Photos");
    await press("New folder", rail());
    await type("Folder name", "photos", dialog());
    await press("Create folder", dialog());
    expect(await dialog().findByRole("alert")).toBeInTheDocument();
    await press("Cancel", dialog());
    await create("Close-ups", "Photos");
    await openList(/^Photos/);
    await press("Folder actions");
    expect(screen.getByRole("menuitem", { name: "Move to Trash (empty it first)" })).toBeDisabled();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" }); await settle();
    await openList(/^Close-ups/);
    await press("Folder actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Move folder to Trash" })); await settle();
    await press("Move to Trash", within(screen.getByRole("alertdialog")));
    await waitFor(() => expect(toast()).toBe("Moved to Trash"));
    expect([list(), ...folders()]).toEqual(["All assets", "Photos0"]);
    await openList(/^Trash/);
    expect(files()).toHaveTextContent("Photos / Close-ups");
    await press("Restore Close-ups");
    await waitFor(() => expect(list()).toBe("Close-ups"));
    expect(folders()).toEqual(["Photos0", "> Close-ups0"]);
  });
});

describe("several files at once", () => {
  it("are picked with their boxes, moved, thrown away and given back together", async () => {
    const { store } = await openAssets();
    const folder = await store.createFolder({ name: "Photos", parentId: null }, await store.mutationToken());
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(rail().getByRole("button", { name: /^Photos/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("checkbox", { name: "Select studio-review.webp" })); await settle();
    const foot = () => within(files().querySelector<HTMLElement>(".cms-upload-hint")!);
    expect(foot().getByRole("status")).toHaveTextContent("1 selected");
    expect(button("Move to Trash", foot())).toBeEnabled();
    fireEvent.click(tile("studio-wall.webp")); await settle();
    expect(foot().getByRole("status")).toHaveTextContent("2 selected");
    expect(selected()).toEqual(["studio-review.webp", "studio-wall.webp"]);
    expect(button("Move to Trash", foot())).toBeDisabled();
    await press("Move to…", foot());
    await pick("Folder", "Photos", dialog());
    await press("Move", dialog());
    await waitFor(() => expect(list()).toBe("Photos"));
    expect(tiles()).toEqual(["studio-review.webp", "studio-wall.webp"]);
    expect(foot().queryByRole("status", { name: "" })).not.toHaveTextContent("selected");
    expect(await store.list({ folderId: folder.id })).toHaveLength(2);
    await choose("Upload files", png("mug.png"));
    await waitFor(() => expect(toast()).toBe("1 file added"));
    for (const name of ["mug.png", "studio-review.webp"]) fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
    await settle();
    await press("Move to Trash", foot());
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Move 2 files to Trash?");
    await press("Move to Trash", within(screen.getByRole("alertdialog")));
    await waitFor(() => expect(list()).toBe("Trash"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select mug.png" })); await settle();
    await press("Select all", foot());
    await press("Restore", foot());
    await waitFor(() => expect(toast()).toBe("2 files restored"));
    expect(await store.list({ state: "trash" })).toEqual([]);
  });

  it("are let go with Escape before anything else is", async () => {
    await openAssets();
    await type("Search assets", "studio");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select studio-review.webp" })); await settle();
    fireEvent.keyDown(document.body, { key: "Escape" }); await settle();
    expect(files()).not.toHaveClass("cms-media--picking");
    expect(tiles()).toHaveLength(3);
    fireEvent.keyDown(document.body, { key: "Escape" }); await settle();
    expect(tiles()).toHaveLength(5);
  });
});

describe("using a file", () => {
  it("puts it into the chosen place as an edit that is not saved yet", async () => {
    const opened = await openAssets();
    fireEvent.click(tile("studio-review.webp")); await settle();
    await press("More file actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Use in content…" })); await settle();
    expect(dialog().getByLabelText("Search places")).toHaveFocus();
    await type("Search places", "small loops", dialog());
    const rows = [...document.querySelectorAll<HTMLElement>(".cms-slot-list button")];
    expect(rows.map(({ textContent }) => textContent)).toEqual([expect.stringMatching(/^Review in small loops.*Social image.*empty$/)]);
    fireEvent.click(rows[0]!);
    await waitFor(() => expect(window.location.pathname + window.location.search).toContain("entry=article-small-loops"));
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveTextContent("Assets");
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    const project = await saved(opened);
    expect(project.providers.content[0]!.entries.find(({ id }) => id === "article-small-loops")!.values["article-social-image-field"]).toBeUndefined();
  });

  it("leads from a use to the place that shows it", async () => {
    await openAssets();
    const link = details().getAllByRole("link")[0]!;
    expect(link).toHaveAttribute("href", expect.stringContaining("entry=article-small-loops"));
    fireEvent.click(link); await settle();
    expect(window.location.search).toContain("entry=article-small-loops");
    expect(window.location.search).toContain("field=article-body-field");
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();
  });

  it("gives its address, Markdown and ID to the clipboard", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { copied.push(text); } }, configurable: true });
    const { store } = await openAssets();
    const { id, authoringUrl } = (await store.list()).find(({ fileName }) => fileName === "journal-map.webp")!;
    for (const name of ["Copy address", "Copy Markdown", "Copy file ID"]) {
      await press("More file actions");
      fireEvent.click(screen.getByRole("menuitem", { name })); await settle();
    }
    expect(copied).toEqual([authoringUrl, `![journal-map](${authoringUrl})`, id]);
    await waitFor(() => expect(toast()).toBe("File ID copied"));
  });

  it("shows it in full, and any earlier version of it", async () => {
    await openAssets();
    fireEvent.click(tile("studio-review.webp")); await settle();
    await choose("Replacement file", png("ignored.png"));
    await press("Replace", details());
    await choose("Replacement file", png("new.png", 7));
    await waitFor(() => expect(toast()).toBe("New version saved"));
    await press("View studio-review.webp");
    expect(dialog().getByRole("img", { name: "studio-review.webp" })).toHaveAttribute("src", "blob:10");
    await press("Close", dialog());
    await press("View version 1");
    expect(dialog().getByRole("heading")).toHaveTextContent("studio-review.webp · Version 1");
    expect(dialog().getByRole("link", { name: "Open in a new tab" })).toHaveAttribute("target", "_blank");
  });
});

describe("a library with limits", () => {
  const SITE: SiteFile[] = ["images/portrait.jpg", "docs/guide.pdf"].map((path) => ({ path, url: `/${path}`, mimeType: path.endsWith("pdf") ? "application/pdf" : "image/jpeg", byteLength: 2048, updatedAt: "2026-01-01T00:00:00.000Z" }));

  it("lists the files of the site's own code, which only its developers change", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(Uint8Array.from([1, 2, 3]))));
    const { store } = await openAssets({ provider: (provider) => ({ ...provider, siteFiles: async () => ({ files: SITE, truncated: true }) }) });
    await openList(/^Site files/);
    expect(tiles()).toEqual(["portrait.jpg", "guide.pdf"]);
    expect(files()).toHaveTextContent("Only the first files of the site are listed.");
    fireEvent.click(tile("portrait.jpg")); await settle();
    expect(window.location.search).toBe("?file=images%2Fportrait.jpg");
    expect(details().queryByRole("button", { name: "Replace" })).toBeNull();
    expect(details().queryByRole("button", { name: "Move to Trash" })).toBeNull();
    expect(details().getByText("The site's code may show this file; this editor cannot tell where.")).toBeInTheDocument();
    await waitFor(() => expect(details().getByText("SHA-256 · 039058c6f2")).toBeInTheDocument());
    expect(await store.list()).toHaveLength(5);
  });

  it("says that the site's files could not be read, and reads them again when asked", async () => {
    let broken = true;
    await openAssets({ provider: (provider) => ({ ...provider, siteFiles: async () => { if (broken) throw new Error("no"); return { files: SITE, truncated: false }; } }) });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The site's own files could not be read.");
    broken = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(tiles()).toContain("portrait.jpg"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers nothing it cannot do", async () => {
    const READS = new Set(["provider", "initialize", "list", "get"]);
    await openAssets({ provider: (provider) => ({ ...provider, store: new Proxy(provider.store, { get: (target, key) => (READS.has(key as string) ? Reflect.get(target, key) as unknown : undefined) }) }) });
    expect(tiles()).toHaveLength(5);
    expect(files()).toHaveTextContent("Files can only be looked at here.");
    expect(button("Upload")).toBeDisabled();
    expect(button("Upload")).toHaveAttribute("title", "Files cannot be added here.");
    expect(rail().queryByRole("button", { name: "New folder" })).toBeNull();
    for (const name of ["Edit file details", "Replace", "Move to Trash"]) expect(button(name, details()), name).toBeDisabled();
    await choose("Upload files", png("mug.png"));
    expect(toast()).toBe("Files cannot be added here.");
  });

  it("can fail to open, and opens when it is asked again", async () => {
    let broken = true;
    await openAssets({ provider: (provider) => ({ ...provider, initialization: { ...provider.initialization, initialize: async () => { if (broken) throw new Error("EACCES"); return provider.initialization.initialize(); } } }) });
    const alert = await screen.findByRole("alert");
    expect(tiles()).toEqual([]);
    broken = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(tiles()).toHaveLength(5));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not exist in every editor", async () => {
    await openAssets({ provider: () => null });
    expect(screen.getByText("This editor has no file library. Files are added where the project runs locally.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
  });
});
