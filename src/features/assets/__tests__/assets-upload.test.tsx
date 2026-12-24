import type { Child } from "@takazudo/zfb/zudo-react";
import { fireEvent, render, screen, settle, waitFor, within } from "../../../test/render";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed } from "@takazudo/zfb/zudo-react";
import { createAssetRecord, type AssetRecord } from "../../../assets";
import {
  ASSET_UPLOAD_ACCEPT,
  ASSET_UPLOAD_BUSY_REJECTION,
  AssetUploadPanel,
  createAssetUpload,
  type AssetUploadStore,
} from "../assets-upload";

const checksum = "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81";
const bytes = new Uint8Array([1]);
const file = (name: string, type = "image/png") => new File([bytes], name, { type });
const record = (fileName: string, id = "uploaded-assets"): AssetRecord => createAssetRecord({ fileName, mimeType: fileName.endsWith(".pdf") ? "application/pdf" : "image/png", byteLength: 1, checksum }, { id, timestamp: "2026-01-01T00:00:00.000Z" });
const transfer = (files: File[], items: Array<{ kind: string; getAsFile(): File | null }> = []) => ({ files, items, types: ["Files"], dropEffect: "none" });
const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

afterEach(() => { vi.restoreAllMocks(); });

/** The route's shape: one queue behind the header's button and the drop strip. */
function Harness({ store, refresh }: { store: AssetUploadStore; refresh: () => Promise<void> }): Child {
  const controller = createAssetUpload({ store, refresh, now: () => 777 });
  return (
    <>
      <button type="button" disabled={computed(() => controller.state.value.busy)} on:click={controller.openPicker}>Upload</button>
      <AssetUploadPanel controller={controller} />
    </>
  );
}

function setup(
  upload = vi.fn<AssetUploadStore["upload"]>().mockImplementation((source) => Promise.resolve(record(source.name))),
  refresh = vi.fn().mockResolvedValue(undefined),
) {
  const rendered = render(<Harness store={{ upload }} refresh={refresh} />);
  const surface = rendered.container.querySelector<HTMLElement>(".sg-assets-upload")!;
  const input = rendered.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  return { ...rendered, surface, input, upload, refresh };
}

describe("Asset upload", () => {
  it.each(["commit-uncertain", "committed-stale"])("retries a safe failure but never offers blind %s retry", async (code) => {
    const upload = vi.fn<AssetUploadStore["upload"]>().mockRejectedValueOnce(new Error("temporary write failure")).mockResolvedValue(record("retry.png"));
    const { input } = setup(upload);
    fireEvent.change(input, { target: { files: [file("retry.png")] } });
    const retry = await screen.findByRole("button", { name: "Retry upload" });
    await waitFor(() => expect(retry).toBeEnabled()); fireEvent.click(retry);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText("Stored", { exact: true })).toBeTruthy());
    upload.mockRejectedValueOnce(Object.assign(new Error("Inspect exact catalog state"), { code }));
    fireEvent.change(input, { target: { files: [file("uncertain.png")] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry upload" })).toBeDisabled());
  });
  it("offers the explicit native picker, resets it before awaiting, and allows a same-file re-pick", async () => {
    const first = deferred<AssetRecord>();
    const upload = vi.fn<AssetUploadStore["upload"]>().mockReturnValueOnce(first.promise).mockResolvedValue(record("same.png"));
    const { input } = setup(upload);
    expect(input).toHaveAttribute("multiple");
    expect(input).toHaveAttribute("accept", ASSET_UPLOAD_ACCEPT);
    expect(screen.getByLabelText("Files to upload")).toBe(input);
    expect(input).toHaveAttribute("tabindex", "-1");
    Object.defineProperty(input, "value", { value: "C:\\fakepath\\same.png", writable: true, configurable: true });
    fireEvent.change(input, { target: { files: [file("same.png")] } });
    expect(input.value).toBe("");
    await settle();
    first.resolve(record("same.png"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Choose files" })).toBeEnabled());
    fireEvent.change(input, { target: { files: [file("same.png")] } });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  });

  it("opens the same file input from the page header's primary action", () => {
    const { input } = setup();
    const click = vi.spyOn(input, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("prevents browser drag navigation, sets copy, and ignores child-crossing dragleave", async () => {
    const { surface } = setup();
    const dataTransfer = transfer([file("drop.png")]);
    expect(fireEvent.dragOver(surface, { dataTransfer })).toBe(false);
    expect(dataTransfer.dropEffect).toBe("copy");
    await settle(); expect(surface).toHaveClass("sg-assets-upload--drag-active");
    const childLeave = new Event("dragleave", { bubbles: true, cancelable: true });
    Object.defineProperty(childLeave, "relatedTarget", { value: screen.getByRole("button", { name: "Choose files" }) });
    fireEvent(surface, childLeave);
    await settle(); expect(surface).toHaveClass("sg-assets-upload--drag-active");
    const outerLeave = new Event("dragleave", { bubbles: true, cancelable: true });
    Object.defineProperty(outerLeave, "relatedTarget", { value: document.body });
    fireEvent(surface, outerLeave);
    await settle(); expect(surface).not.toHaveClass("sg-assets-upload--drag-active");
    expect(fireEvent.drop(surface, { dataTransfer })).toBe(false);
    await screen.findByText("Stored");
  });

  it("uses item files before the transfer file list", async () => {
    const { surface, upload } = setup();
    const itemFile = file("item.png");
    fireEvent.drop(surface, { dataTransfer: transfer([file("fallback.png")], [{ kind: "file", getAsFile: () => itemFile }]) });
    await waitFor(() => expect(upload).toHaveBeenCalledWith(itemFile));
    expect(upload).not.toHaveBeenCalledWith(expect.objectContaining({ name: "fallback.png" }));
  });

  it("claims item-only image paste synchronously, generates its name, and leaves ordinary text paste unclaimed", async () => {
    const { surface, upload } = setup();
    const nameless = file("", "image/png");
    expect(fireEvent.paste(surface, { clipboardData: transfer([], [{ kind: "file", getAsFile: () => nameless }]) })).toBe(false);
    await waitFor(() => expect(upload).toHaveBeenCalledWith(expect.objectContaining({ name: "pasted-image-777.png" })));
    expect(fireEvent.paste(surface, { clipboardData: { files: [], items: [{ kind: "string", getAsFile: () => null }], types: ["text/plain"] } })).toBe(true);
  });

  it("uses a synchronous busy guard so a second paste is unclaimed", async () => {
    const pending = deferred<AssetRecord>();
    const upload = vi.fn<AssetUploadStore["upload"]>().mockReturnValue(pending.promise);
    const { surface } = setup(upload);
    const clipboardData = transfer([file("first.png")]);
    expect(fireEvent.paste(surface, { clipboardData })).toBe(false);
    expect(fireEvent.paste(surface, { clipboardData: transfer([file("second.png")]) })).toBe(true);
    expect(upload).toHaveBeenCalledTimes(1);
    await settle(); expect(screen.getByText(ASSET_UPLOAD_BUSY_REJECTION)).toBeInTheDocument();
    pending.resolve(record("first.png"));
    await screen.findByText("Stored");
  });

  it("uploads sequentially, continues after errors, displays server-returned names, and refreshes once", async () => {
    const first = deferred<AssetRecord>();
    const second = deferred<AssetRecord>();
    const third = deferred<AssetRecord>();
    const upload = vi.fn<AssetUploadStore["upload"]>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
    const refresh = vi.fn().mockResolvedValue(undefined);
    const { input } = setup(upload, refresh);
    fireEvent.change(input, { target: { files: [file("one.png"), file("two.png"), file("three.png")] } });
    expect(upload).toHaveBeenCalledTimes(1);
    first.resolve(record("server-one.png"));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    second.reject(new Error("Invalid image bytes."));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
    expect(refresh).not.toHaveBeenCalled();
    third.resolve(record("three.png"));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    const status = screen.getByRole("list", { name: "Upload status" });
    expect(within(status).getByText("Stored as server-one.png")).toBeInTheDocument();
    expect(within(status).getByText("Invalid image bytes.")).toBeInTheDocument();
    expect(within(status).getAllByText("Stored")).toHaveLength(2);
    expect(within(status).getByText("Failed")).toBeInTheDocument();
    expect(status.parentElement).toHaveAttribute("aria-live", "polite");
  });

  it("keeps a failed row across the next batch until it is dismissed", async () => {
    const upload = vi.fn<AssetUploadStore["upload"]>()
      .mockRejectedValueOnce(new Error("Invalid image bytes."))
      .mockImplementation((source) => Promise.resolve(record(source.name)));
    const { input } = setup(upload);

    fireEvent.change(input, { target: { files: [file("broken.png")] } });
    await screen.findByText("Failed");

    fireEvent.change(input, { target: { files: [file("good.png")] } });
    await screen.findByText("Stored");
    const status = screen.getByRole("list", { name: "Upload status" });
    expect(within(status).getAllByRole("listitem")).toHaveLength(2);
    // Two batches, two rows, two distinct keys — a reused id would have made
    // the second drop overwrite the failure rather than sit beside it.
    expect(within(status).getByText("broken.png")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss broken.png" }));
    await settle(); expect(within(status).queryByText("broken.png")).toBeNull();
    expect(within(status).getAllByRole("listitem")).toHaveLength(1);
  });
});
