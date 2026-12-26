import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../../components/overlay/__tests__/overlay-test-environment";
import { App } from "../../../../App";
import type { AssetSnapshot, SiteFile } from "../../../../assets";
import type { AssetFileProvider, AssetFileProviderStore } from "../../../../assets/storage/file-provider";
import { EditorialError, type ContentEditorialBoundary } from "../../../../content/editorial";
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
import type { HostPageSource } from "../../preview/host-pages";

const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const png = (name: string, ...more: number[]) => new File([Uint8Array.from([...PNG, ...more, name.length])], name, { type: "image/png" });
const csv = (name: string, text = "a,b\n1,2\n") => new File([text], name, { type: "text/csv" });

interface Opened {
  readonly at?: string;
  /** Whether the window has room for one pane only. */
  readonly phone?: boolean;
  readonly change?: (project: SiteProject) => void;
  readonly provider?: (provider: AssetFileProvider) => AssetFileProvider | null;
  /** Holds the project back, so nobody knows yet which place shows which file. */
  readonly pagesAfter?: Promise<void>;
  /** Runs before each write of an Entry. */
  readonly beforeSave?: () => Promise<void>;
  /** Draws the site's pages where the site has a renderer of its own. */
  readonly hostPages?: HostPageSource;
}

/** `target` with some of its members put in place of its own. */
const instead = <T extends object>(target: T, own: Partial<Record<keyof T, unknown>>): T => new Proxy(target, { get: (real, key) => (Object.hasOwn(own, key) ? own[key as keyof T] : Reflect.get(real, key)) });

/** The whole editor over Sample Studio and its real files, all of it held in memory. */
async function openAssets({ at = "/assets", phone = false, change, provider: adapt = (provider) => provider, pagesAfter, beforeSave, hostPages }: Opened = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query.includes("max-width"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  window.history.replaceState(null, "", at);
  const project = loadSampleSiteProject({ componentPack: activeComponentProvider.manifest });
  change?.(project);
  const snapshot = JSON.parse(await readFile(join(SAMPLE_ASSETS_STORE_ROOT, "catalog.json"), "utf8")) as AssetSnapshot;
  const { provider } = await createDemoAsset(snapshot);
  const { store } = provider;
  const integration = createProductionProviderIntegration({
    project, sourceRevision: await computeSiteProjectRevision(project), createProviders: createDemoWorkspaceProviders(), assetProvider: adapt(provider), publishedContent: async () => project.providers.content,
    ...(hostPages ? { hostPages } : {}),
  });
  expect(await integration.initialization.initialize()).toEqual({ status: "ready" });
  const read: typeof integration.getCurrentSiteProject = async (options) => { await pagesAfter; return integration.getCurrentSiteProject(options); };
  const contentProviders = integration.contentProviders.map((content) => {
    const { editorial } = content.store as unknown as { editorial: ContentEditorialBoundary };
    return { ...content, store: instead(content.store as ContentStore & { editorial: ContentEditorialBoundary }, { editorial: instead(editorial, { saveFields: async (request: Parameters<ContentEditorialBoundary["saveFields"]>[0]) => { await beforeSave?.(); return editorial.saveFields(request); } }) }) };
  });
  render(<App integration={{ ...integration, getCurrentSiteProject: read, contentProviders }} hostedDemo />);
  await waitFor(() => { expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Assets"); expect(document.body).not.toHaveTextContent(pagesAfter ? /Reading the library/ : /Reading the library|Looking for the places/); });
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

  it("follows a link to a file that came after the list was read", async () => {
    const { store } = await openAssets();
    fireEvent.click(screen.getAllByRole("link", { name: "Content" })[0]!);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Files" })).toBeNull());
    const { id } = await store.upload(png("added elsewhere.png"));
    window.history.pushState(null, "", `/assets?provider=asset-files&asset=${id}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(selected()).toEqual(["added elsewhere.png"]));
    expect(toast()).toBe("");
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
    expect(list()).toBe("Uploads");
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
    const { store } = await openAssets({ provider: (provider) => ({ ...provider, store: instead(provider.store, {
      upload: async (...input: Parameters<AssetFileProviderStore["upload"]>) => { if (broken) throw Object.assign(new Error("offline"), { name: "AssetPersistenceError", code: "unavailable" }); return provider.store.upload(...input); },
    }) }) });
    await choose("Upload files", png("mug.png"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/^mug\.png: /);
    broken = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(selected()).toEqual(["mug.png"]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect((await store.list()).filter(({ fileName }) => fileName === "mug.png")).toHaveLength(1);
  });

  it("takes files while the library is still being read", async () => {
    let go!: () => void;
    const wait = new Promise<void>((resolve) => { go = resolve; });
    const opening = openAssets({ provider: (provider) => ({ ...provider, store: instead(provider.store, { snapshot: async () => { await wait; return (provider.store as AssetFileProviderStore).snapshot(); } }) }) });
    await waitFor(() => expect(button("Upload")).toBeEnabled());
    await choose("Upload files", png("mug.png"));
    expect(document.body).toHaveTextContent("Reading the library");
    go();
    const { store } = await opening;
    await waitFor(() => expect(toast()).toBe("1 file added"));
    expect(selected()).toEqual(["mug.png"]);
    expect(await store.list()).toHaveLength(6);
  });

  it("leaves the author where they are when they went on meanwhile", async () => {
    let go!: () => void;
    const wait = new Promise<void>((resolve) => { go = resolve; });
    await openAssets({ provider: (provider) => ({ ...provider, store: instead(provider.store, { upload: async (...input: Parameters<AssetFileProviderStore["upload"]>) => { await wait; return provider.store.upload(...input); } }) }) });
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

  it("puts a change on top of someone else's when it is tried again", async () => {
    const { store } = await openAssets({ provider: overtaken("updateMetadata", noted) });
    await press("Edit file details");
    await type("File name", "map.webp", dialog());
    await press("Save details", dialog());
    expect(await dialog().findByRole("alert")).toHaveTextContent("This changed elsewhere in the meantime.");
    await press("Save details", dialog());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await store.list()).find(({ fileName }) => fileName === "map.webp")).toMatchObject({ note: "Theirs" });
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

/** Someone else gets in just before the first change of this kind arrives. */
const overtaken = <K extends "updateMetadata" | "updateFolder" | "trashFolder">(kind: K, elsewhere: (store: AssetFileProviderStore, id: string) => Promise<unknown>) => (provider: AssetFileProvider): AssetFileProvider => {
  let first = true;
  const change = async (id: string, ...rest: unknown[]) => {
    if (first) { first = false; await elsewhere(provider.store, id); }
    return (provider.store[kind] as (...input: unknown[]) => Promise<unknown>)(id, ...rest);
  };
  return { ...provider, store: instead(provider.store, { [kind]: change }) };
};
const revisionOf = async (store: AssetFileProviderStore, id: string) => { const { records, folders } = await store.snapshot(); return [...records, ...folders].find((item) => item.id === id)!.revision; };
const noted = async (store: AssetFileProviderStore, id: string) => store.updateMetadata(id, { note: "Theirs" }, { expectedRevision: await revisionOf(store, id) });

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

  it("leaves the version a text names in its address, and says so", async () => {
    const current = (await (await openAssets()).store.list()).find(({ id }) => id === MAP)!.versionId;
    cleanup();
    const text = `![Map](/uploaded-assets/asset-${MAP}/sha256-${current})`;
    const opened = await openAssets({ change: ({ providers }) => { providers.content[0]!.entries.find(({ id }) => id === "article-first-question")!.values["article-body-field"] = text; } });
    fireEvent.click(tile("journal-map.webp")); await settle();
    await press("Replace", details());
    expect(screen.getByRole("alertdialog")).toHaveTextContent("This changes 3 places. 1 place keeps its own version.");
    await press("Choose file");
    await choose("Replacement file", png("new.png", 7));
    await waitFor(() => expect(toast()).toBe("New version saved"));
    expect((await saved(opened)).providers.content[0]!.entries.find(({ id }) => id === "article-first-question")!.values["article-body-field"]).toBe(text);
    await waitFor(() => expect(uses().filter((row) => row!.includes("Version 1"))).toHaveLength(1));
  });

  it("waits until the places that show the file are known", async () => {
    let arrive!: () => void;
    await openAssets({ pagesAfter: new Promise<void>((resolve) => { arrive = resolve; }) });
    expect(details().getByText("Looking for the places that show this file…")).toBeInTheDocument();
    expect(button("Replace", details())).toBeDisabled();
    await press("More file actions");
    expect(screen.getByRole("menuitem", { name: "Edit image…" })).toBeDisabled();
    arrive();
    await waitFor(() => expect(button("Replace", details())).toBeEnabled());
    expect(screen.getByRole("menuitem", { name: "Edit image…" })).toBeEnabled();
  });

  it("asks before the tab is closed until every place shows the new version, and says how far it is", async () => {
    const steps: (() => void)[] = [];
    const step = () => new Promise<void>((resolve) => { steps.push(resolve); });
    const current = (await (await openAssets()).store.list()).find(({ id }) => id === MAP)!.versionId;
    cleanup();
    const opened = await openAssets({
      change: ({ providers }) => { for (const id of ["article-moving-parts", "article-small-loops"]) providers.content[0]!.entries.find((entry) => entry.id === id)!.values[FIELD] = pin(current) as never; },
      provider: (provider) => ({ ...provider, store: instead(provider.store, { replace: async (...input: Parameters<AssetFileProviderStore["replace"]>) => { await step(); return provider.store.replace(...input); } }) }),
      beforeSave: step,
    });
    const asks = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    const progress = () => within(files().querySelector<HTMLElement>(".cms-upload-hint")!).getByRole("status").textContent;
    expect(asks()).toBe(false);
    await press("Replace", details());
    await press("Choose file");
    await choose("Replacement file", png("new.png", 7));
    for (const [at, text] of ["Saving the new version…", "Updating entry 1 of 2…", "Updating entry 2 of 2…"].entries()) {
      await waitFor(() => expect(steps).toHaveLength(at + 1));
      expect([progress(), asks()]).toEqual([text, true]);
      expect(button("Replace", details())).toBeDisabled();
      steps[at]!();
    }
    await waitFor(() => expect(toast()).toBe("New version saved"));
    await waitFor(() => expect([progress(), asks()]).toEqual(["", false]));
    const { document } = (await opened.store.snapshot()).records.find(({ id }) => id === MAP)!;
    const project = await saved(opened);
    expect(["article-moving-parts", "article-small-loops"].map((id) => pinned(project, id, FIELD))).toEqual([document.currentVersionId, document.currentVersionId]);
  });

  it("says which part is missing when a place could not follow", async () => {
    const current = (await (await openAssets()).store.list()).find(({ id }) => id === MAP)!.versionId;
    cleanup();
    await openAssets({
      change: ({ providers }) => { providers.content[0]!.entries.find(({ id }) => id === "article-small-loops")!.values[FIELD] = pin(current) as never; },
      beforeSave: async () => { throw new EditorialError("invalid-request", "The disk is full."); },
    });
    await press("Replace", details());
    await press("Choose file");
    await choose("Replacement file", png("new.png", 7));
    expect(await screen.findByRole("alert")).toHaveTextContent("The new version is saved, but not every place shows it yet. The disk is full.");
    expect(toast()).toBe("");
    await waitFor(() => expect(uses().filter((row) => row!.includes("Version 1"))).toHaveLength(1));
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

  it("take a change again after someone else changed them, and keep the place that was chosen", async () => {
    await openAssets({ provider: overtaken("updateFolder", async (store, id) => {
      await store.updateFolder(id, { name: "Symbols" }, { expectedRevision: await revisionOf(store, id) });
      const covers = await store.createFolder({ name: "Covers", parentId: null }, await store.mutationToken());
      await store.updateFolder(covers.id, { index: 0 }, { expectedRevision: covers.revision, expectedMutationToken: await store.mutationToken() });
    }) });
    await create("Photos"); await create("Plans"); await create("Icons");
    await openList(/^Icons/);
    await press("Folder actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename or move…" })); await settle();
    await pick("Position", "After Photos", dialog());
    await press("Save folder", dialog());
    expect(await dialog().findByRole("alert")).toHaveTextContent("This changed elsewhere in the meantime.");
    await press("Save folder", dialog());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(folders()).toEqual(["Covers0", "Photos0", "Symbols0", "Plans0"]);
  });

  it("go to the Trash when that is asked for again", async () => {
    await openAssets({ provider: overtaken("trashFolder", async (store, id) => store.updateFolder(id, { name: "Pictures" }, { expectedRevision: await revisionOf(store, id) })) });
    await create("Photos");
    await press("Folder actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Move folder to Trash" })); await settle();
    const question = within(screen.getByRole("alertdialog"));
    await press("Move to Trash", question);
    expect(await question.findByRole("alert")).toHaveTextContent("This changed elsewhere in the meantime.");
    await press("Move to Trash", question);
    await waitFor(() => expect(toast()).toBe("Moved to Trash"));
    expect(folders()).toEqual([]);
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

  it("are moved to the end when one was refused at first", async () => {
    const { store } = await openAssets({ provider: overtaken("updateMetadata", async (store) => noted(store, (await store.list()).find(({ fileName }) => fileName === "studio-wall.webp")!.id)) });
    const folder = await store.createFolder({ name: "Photos", parentId: null }, await store.mutationToken());
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(rail().getByRole("button", { name: /^Photos/ })).toBeInTheDocument());
    for (const name of ["studio-review.webp", "studio-wall.webp"]) fireEvent.click(screen.getByRole("checkbox", { name: `Select ${name}` }));
    await settle();
    await press("Move to…");
    await pick("Folder", "Photos", dialog());
    await press("Move", dialog());
    expect(await dialog().findByRole("alert")).toHaveTextContent("This changed elsewhere in the meantime.");
    expect(await store.list({ folderId: folder.id })).toHaveLength(1);
    await press("Move", dialog());
    await waitFor(() => expect(list()).toBe("Photos"));
    expect((await store.list({ folderId: folder.id })).map(({ fileName }) => fileName).sort()).toEqual(["studio-review.webp", "studio-wall.webp"]);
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

  describe("where the site draws its own pages", () => {
    const UNKNOWN = "The site's code may show this file; this editor cannot tell where.";
    const LOOKING = "Looking for the places that show this file…";
    const siteFiles = vi.fn(async () => ({ files: SITE, truncated: false }));
    const withSiteFiles = (hostPages: HostPageSource) => openAssets({ hostPages, provider: (provider) => ({ ...provider, siteFiles }) });
    const drawn = (body: string) => `<!doctype html><html><head></head><body><main>${body}</main></body></html>`;
    const show = async (name: string) => { fireEvent.click(tile(name)); await settle(); };

    beforeEach(() => { siteFiles.mockClear(); });

    it("finds the files its code shows in the pages, and draws each page once", async () => {
      const asked: string[] = [];
      let arrive!: () => void;
      const ready = new Promise<void>((resolve) => { arrive = resolve; });
      await withSiteFiles({ async read({ pathname, entries, without }) {
        asked.push(pathname);
        expect([entries, without]).toEqual([[], []]);
        await ready;
        return drawn(pathname === "/journal" ? '<img src="/images/portrait.jpg">' : "");
      } });
      await openList(/^Site files/);
      await show("portrait.jpg");
      expect(details().getByText(LOOKING)).toBeInTheDocument();
      expect(rail().getByRole("button", { name: /^In use/ })).toHaveTextContent("…");
      expect(asked).toHaveLength(3);
      await openList(/^In use/);
      await type("Search assets", "portrait");
      expect(screen.getByText("Looking for the places that show the files…")).toBeInTheDocument();
      arrive();
      await waitFor(() => expect(tiles()).toEqual(["portrait.jpg"]));
      expect(uses()).toEqual(["Journal/journal"]);
      await openList(/^Site files/);
      expect(tile("portrait.jpg")).toHaveTextContent("1 use");
      expect(rail().getByRole("button", { name: /^In use/ })).toHaveTextContent("5");
      await show("guide.pdf");
      expect(details().getByText("No page shows this file. A stylesheet or script may still use it.")).toBeInTheDocument();
      await openList(/^Unused/);
      expect(tiles()).toContain("guide.pdf");
      expect(siteFiles).toHaveBeenCalledOnce();
      fireEvent.focus(window);
      await waitFor(() => expect(siteFiles).toHaveBeenCalledTimes(2));
      await settle();
      expect(new Set(asked).size).toBe(asked.length);
    });

    it("looks again when the site changes meanwhile", async () => {
      const { project } = await withSiteFiles({ async read({ entries }) { return drawn(entries.length ? '<img src="/images/portrait.jpg">' : ""); } });
      await openList(/^Site files/);
      await show("portrait.jpg");
      await waitFor(() => expect(details().getByText(/^No page shows this file/)).toBeInTheDocument());
      typeElsewhere(project, "article-first-question", "article-title-field", "Another question");
      await waitFor(() => expect(uses()).toContain("Home/"));
    });

    it("calls no file unused while a page could not be drawn, and tries again", async () => {
      let broken = true;
      await withSiteFiles({ async read({ pathname }) {
        if (broken && pathname === "/journal") throw new Error("This page cannot be drawn.");
        return drawn(pathname === "/" ? '<img src="/images/portrait.jpg">' : "");
      } });
      await openList(/^Site files/);
      await show("portrait.jpg");
      await waitFor(() => expect(uses()).toEqual(["Home/"]));
      await show("guide.pdf");
      expect(details().getByText(UNKNOWN)).toBeInTheDocument();
      broken = false;
      fireEvent.focus(window);
      await waitFor(() => expect(details().getByText(/^No page shows this file/)).toBeInTheDocument());
    });

    it("asks a server that can tell for all pages at once", async () => {
      const read = vi.fn();
      await withSiteFiles({ read, references: async () => [{ pathname: "/", references: [{ path: "/docs/guide.pdf", nodes: [] }] }] });
      await openList(/^Site files/);
      await show("guide.pdf");
      await waitFor(() => expect(uses()).toEqual(["Home/"]));
      await show("portrait.jpg");
      expect(details().getByText(/^No page shows this file/)).toBeInTheDocument();
      expect(read).not.toHaveBeenCalled();
    });
  });

  it("says that the site's files could not be read, and follows a link to one once they are", async () => {
    let broken = true;
    await openAssets({ at: "/assets?file=images%2Fportrait.jpg", provider: (provider) => ({ ...provider, siteFiles: async () => { if (broken) throw new Error("no"); return { files: SITE, truncated: false }; } }) });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The site's own files could not be read.");
    expect(toast()).toBe("");
    broken = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(selected()).toEqual(["portrait.jpg"]));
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
