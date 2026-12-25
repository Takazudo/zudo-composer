import { webcrypto } from "node:crypto";
import { computed, signal } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ASSET_MAX_BYTE_LENGTH, summarizeAsset, type AssetProvider, type SiteFile } from "../../../assets";
import { cleanup, fireEvent, render, screen, settle, waitFor, within } from "../../../test/render";
import { AssetPicker, type AssetPickerProps } from "../asset-picker";
import { projectFiles, readableAddress } from "../files";
import { createAssetLibrary } from "../library";
import { PDF, PNG, providerFixture } from "./versioned-fixture";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const image = (fileName: string, note = "") => ({ fileName, declaredMimeType: "image/png", bytes: PNG, note });
const png = (name: string) => new File([Uint8Array.from([...PNG, name.length])], name, { type: "image/png" });

async function library() {
  const fixture = await providerFixture();
  const hero = await fixture.filesystem.upload(image("hero.png", "Mountain sunrise"));
  const guide = await fixture.filesystem.upload({ fileName: "guide.pdf", declaredMimeType: "application/pdf", bytes: PDF });
  return { ...fixture, hero, guide };
}

async function open({ provider, site = [], ...props }: Partial<Omit<AssetPickerProps, "library">> & { provider: AssetProvider; site?: readonly SiteFile[] }) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const files = createAssetLibrary(provider);
  render(<AssetPicker kind="image" library={files} files={computed(() => projectFiles(files.state.value.records, site, (url) => readableAddress(provider, url)))} refresh={() => void files.open()} onSelect={onSelect} onClose={onClose} {...props} />);
  await waitFor(() => expect(screen.queryByText("Reading the library…")).toBeNull());
  return { onSelect, onClose, dialog: screen.getByRole("dialog") };
}

const names = () => [...document.querySelectorAll(".cms-picker-choice > b")].map((name) => name.textContent);
const search = () => screen.getByRole("searchbox");
const type = async (text: string) => { fireEvent.input(search(), { target: { value: text } }); await settle(); };
const pick = async (label: string, value: string) => { fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value } }); await settle(); };
const uploadInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
const chooseFile = (file: File) => { Object.defineProperty(uploadInput(), "files", { value: [file], configurable: true }); fireEvent.change(uploadInput()); };

describe("Asset picker", () => {
  it("offers images only and uses one with a single press", async () => {
    const { provider, hero } = await library();
    const { onSelect, onClose, dialog } = await open({ provider, current: { providerId: provider.descriptor.id, assetId: hero.id } });
    expect(dialog).toHaveAccessibleName("Choose an image");
    expect(search()).toHaveFocus();
    expect(screen.queryByRole("combobox", { name: "File type" })).toBeNull();
    const chosen = screen.getByRole("button", { name: /hero\.png/ });
    expect(chosen).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: /guide\.pdf/ })).toBeNull();
    fireEvent.click(chosen);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: "image", asset: { providerId: provider.descriptor.id, assetId: hero.id, versionId: hero.document.currentVersionId }, alt: "", decorative: false, caption: "" });
  });

  it("never offers a file that is in the Trash", async () => {
    const { provider, filesystem } = await library();
    const gone = await filesystem.upload(image("gone.png"));
    await filesystem.trash(gone.id, { expectedRevision: gone.revision });
    await open({ provider });
    expect(names()).toEqual(["hero.png"]);
  });

  it("finds a file by name, note or type and clears the filters again", async () => {
    const { provider } = await library();
    await open({ provider, kind: "link" });
    expect(names()).toEqual(["guide.pdf", "hero.png"]);
    await type("SUNRISE");
    expect(names()).toEqual(["hero.png"]);
    await type("pdf");
    expect(names()).toEqual(["guide.pdf"]);
    await type("missing");
    expect(names()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("No matching files.");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await settle();
    expect(search()).toHaveValue("");
    expect(search()).toHaveFocus();
    expect(names()).toEqual(["guide.pdf", "hero.png"]);
    await pick("File type", "document");
    expect(names()).toEqual(["guide.pdf"]);
  });

  it("orders by name, date or size", async () => {
    const { provider, hero, guide } = await library();
    const files = signal(projectFiles([
      { ...summarizeAsset(hero), updatedAt: "2026-02-01T00:00:00.000Z", byteLength: 2 },
      { ...summarizeAsset(guide), updatedAt: "2026-01-01T00:00:00.000Z", byteLength: 9 },
      { ...summarizeAsset(hero), id: "alpha", fileName: "alpha.png", updatedAt: "2026-03-01T00:00:00.000Z", byteLength: 5 },
    ], [], (url) => url));
    await open({ provider, kind: "download", files });
    expect(names()).toEqual(["alpha.png", "guide.pdf", "hero.png"]);
    await pick("Order", "updated");
    expect(names()).toEqual(["alpha.png", "hero.png", "guide.pdf"]);
    await pick("Order", "size");
    expect(names()).toEqual(["guide.pdf", "alpha.png", "hero.png"]);
  });

  it("narrows to a folder and uploads into it", async () => {
    const { provider, filesystem } = await library();
    const parent = await filesystem.createFolder({ name: "Photos", parentId: null }, await filesystem.mutationToken());
    const folder = await filesystem.createFolder({ name: "Team", parentId: parent.id }, await filesystem.mutationToken());
    await filesystem.upload({ ...image("team.png"), folderId: folder.id });
    const { onSelect } = await open({ provider });
    expect(within(screen.getByRole("combobox", { name: "Folder" })).getAllByRole("option").map((option) => option.textContent)).toEqual(["All folders", "Uploads", "Photos", "Photos / Team"]);
    expect(screen.getByRole("button", { name: /team\.png/ })).toHaveTextContent("Team");
    await pick("Folder", "uploads");
    expect(names()).toEqual(["hero.png"]);
    await pick("Folder", `folder:${folder.id}`);
    expect(names()).toEqual(["team.png"]);
    chooseFile(png("fresh.png"));
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect((await filesystem.list()).find(({ fileName }) => fileName === "fresh.png")).toMatchObject({ folderId: folder.id });
  });

  describe("with files of the site itself", () => {
    const own = (path: string, mimeType: string): SiteFile => ({ path, url: `/${path}`, mimeType, byteLength: 12, updatedAt: "2026-02-01T00:00:00.000Z" });
    const site = [own("images/logo.png", "image/png"), own("fonts/text.woff2", "font/woff2"), own("mark.svg", "image/svg+xml")];
    const serve = (bytes: Uint8Array<ArrayBuffer>) => {
      const read = vi.fn(async () => ({ ok: true, blob: async () => new Blob([bytes], { type: "image/png" }) }) as Response);
      vi.stubGlobal("fetch", read);
      vi.stubGlobal("crypto", webcrypto);
      return read;
    };

    it("offers those the library can take, and keeps a copy of the chosen one there", async () => {
      const read = serve(Uint8Array.from([...PNG, 7]));
      const { provider, filesystem } = await library();
      const { onSelect, onClose } = await open({ provider, site });
      expect(names()).toEqual(["hero.png", "logo.png"]);
      expect(within(screen.getByRole("combobox", { name: "Folder" })).getAllByRole("option").map((option) => option.textContent)).toEqual(["All folders", "Uploads", "Site files"]);
      expect(screen.getByRole("button", { name: /hero\.png/ })).toHaveTextContent("Uploads");
      await pick("Folder", "site");
      expect(names()).toEqual(["logo.png"]);
      expect(screen.getByRole("button", { name: /logo\.png/ })).toHaveTextContent("Site files");
      fireEvent.click(screen.getByRole("button", { name: /logo\.png/ }));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(read).toHaveBeenCalledExactlyOnceWith("/images/logo.png");
      const added = (await filesystem.list()).find(({ fileName }) => fileName === "logo.png")!;
      expect(added.folderId).toBeNull();
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "image", asset: { providerId: provider.descriptor.id, assetId: added.id, versionId: added.versionId } }));
    });

    it("uses the library's own file when it holds the same bytes", async () => {
      serve(PNG);
      const { provider, filesystem, hero } = await library();
      const { onSelect } = await open({ provider, site });
      fireEvent.click(screen.getByRole("button", { name: /logo\.png/ }));
      await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
      expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ asset: expect.objectContaining({ assetId: hero.id }) }));
      expect(await filesystem.list()).toHaveLength(2);
    });

    it("offers none where nothing can be added", async () => {
      const { provider, filesystem } = await library();
      const readOnly = { ...provider, store: { list: () => filesystem.list(), get: (id: string) => filesystem.get(id) } } as unknown as AssetProvider;
      await open({ provider: readOnly, site });
      expect(names()).toEqual(["hero.png"]);
      expect(screen.queryByRole("combobox", { name: "Folder" })).toBeNull();
    });
  });

  it("offers the site's own picture first until something is searched", async () => {
    const { provider } = await library();
    const back = vi.fn();
    const { onSelect, onClose, dialog } = await open({ provider, title: "Social image", siteDefault: { name: "Example site", chosen: true, cover: () => <i>cover</i>, onSelect: back } });
    expect(dialog).toHaveAccessibleName("Social image");
    expect(names()).toEqual(["Use site default", "hero.png"]);
    await type("hero");
    expect(names()).toEqual(["hero.png"]);
    await type("");
    const own = screen.getByRole("button", { name: /Use site default/ });
    expect(own).toHaveAttribute("aria-pressed", "true");
    expect(own).toHaveTextContent("Example site");
    fireEvent.click(own);
    expect(back).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("uses an uploaded, dropped or pasted image at once", async () => {
    const { provider, filesystem } = await library();
    for (const [name, give] of [
      ["picked.png", chooseFile],
      ["dropped.png", (file: File) => {
        const dataTransfer = { types: ["Files"], files: [file], items: [], dropEffect: "" };
        fireEvent.dragOver(document.querySelector(".cms-picker")!, { dataTransfer });
        fireEvent.drop(document.querySelector(".cms-picker")!, { dataTransfer });
      }],
      ["pasted.png", (file: File) => fireEvent.paste(search(), { clipboardData: { files: [file], items: [] } })],
    ] as const) {
      const { onSelect, onClose } = await open({ provider });
      give(png(name));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      const added = (await filesystem.list()).find(({ fileName }) => fileName === name)!;
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "image", asset: { providerId: provider.descriptor.id, assetId: added.id, versionId: added.versionId } }));
      cleanup();
    }
  });

  it("explains why a file cannot be uploaded and keeps the list", async () => {
    const { provider } = await library();
    const { onSelect } = await open({ provider });
    chooseFile(new File([PDF], "guide.pdf", { type: "application/pdf" }));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Choose an image: PNG, JPEG, GIF or WebP.");
    const big = png("big.png");
    Object.defineProperty(big, "size", { value: ASSET_MAX_BYTE_LENGTH + 1 });
    chooseFile(big);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Use a nonempty file up to 25 MB."));
    expect(names()).toEqual(["hero.png"]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("opens the file chooser for an upload and hides uploading where nothing can be written", async () => {
    const { provider, filesystem } = await library();
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    await open({ provider, intent: "upload" });
    expect(click).toHaveBeenCalledTimes(1);
    cleanup();
    const readOnly = { ...provider, store: { list: () => filesystem.list(), get: (id: string) => filesystem.get(id) } } as unknown as AssetProvider;
    await open({ provider: readOnly, intent: "upload" });
    expect(click).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(uploadInput()).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Folder" })).toBeNull();
    expect(names()).toEqual(["hero.png"]);
  });

  it("asks for another look when the file was replaced in the meantime", async () => {
    const { provider, filesystem, hero } = await library();
    const { onSelect, onClose } = await open({ provider });
    const next = await filesystem.replace(hero.id, { bytes: Uint8Array.from([...PNG, 9]) }, { expectedRevision: hero.revision });
    fireEvent.click(screen.getByRole("button", { name: /hero\.png/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("This file was replaced just now."));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /hero\.png/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ asset: expect.objectContaining({ versionId: next.document.currentVersionId }) }));
  });

  it("drops a file that left the library and says so", async () => {
    const { provider, filesystem, hero } = await library();
    const { onSelect } = await open({ provider });
    await filesystem.trash(hero.id, { expectedRevision: hero.revision });
    fireEvent.click(screen.getByRole("button", { name: /hero\.png/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("no longer in the library"));
    expect(names()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("There are no images yet.");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows the bytes the provider serves, or the type of a picture that does not load", async () => {
    const { provider, hero } = await library();
    await open({ provider: { ...provider, previewUrl: (url: string) => `blob:https://example.test/${url.split("/").at(-1)}` } });
    const picture = document.querySelector<HTMLImageElement>(".cms-picker-cover img")!;
    expect(picture.src).toMatch(/^blob:https:\/\/example\.test\//);
    fireEvent.error(picture);
    await settle();
    expect(screen.getByRole("button", { name: new RegExp(hero.document.fileName) })).toHaveTextContent("PNG");
    expect(document.querySelector(".cms-picker-cover img")).toBeNull();
  });
});
