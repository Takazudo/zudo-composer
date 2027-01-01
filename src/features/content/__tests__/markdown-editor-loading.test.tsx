import { signal } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, settle, settleTasks } from "../../../test/render";
import { MarkdownEditor } from "../markdown-editor";

const source = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock("../load-markdown-source", () => ({ loadMarkdownSource: source.load }));
afterEach(() => { cleanup(); source.load.mockReset(); });

const editor = (value = signal("一行目\n\n二行目")) => ({ value, ...render(<MarkdownEditor identity="entry:body" label="Body" labelledBy="body" value={value} initialMode="edit" onChange={() => undefined} />) });

describe("a Markdown field before its source editor is there", () => {
  it("mounts one editor with the latest text and enables formatting only when ready", async () => {
    const module = await import("../markdown-source");
    let release!: () => void;
    source.load.mockReturnValue(new Promise((resolve) => { release = () => resolve(module); }));
    const { container, value } = editor();
    await settle();
    const waiting = container.querySelector(".sg-content-markdown-editor__waiting")!;
    expect(waiting.textContent).toBe("一行目\n\n二行目");
    expect(screen.getByRole("button", { name: "Bold" })).toBeDisabled();
    value.value = "書き直した"; await settle();
    expect(waiting.textContent).toBe("書き直した");
    expect(screen.queryByRole("alert")).toBeNull();
    release();
    await settleTasks();
    expect(waiting).not.toBeInTheDocument();
    expect(container.querySelectorAll(".cm-editor")).toHaveLength(1);
    expect(container.querySelector(".cm-content")).toHaveTextContent("書き直した");
    expect(screen.getByRole("button", { name: "Bold" })).toBeEnabled();
  });

  it("does not mount after leaving the field during the import", async () => {
    const createMarkdownEditor = vi.fn();
    let release!: () => void;
    source.load.mockReturnValue(new Promise((resolve) => { release = () => resolve({ createMarkdownEditor }); }));
    const { unmount } = editor();
    await settle();
    expect(source.load).toHaveBeenCalledOnce();
    unmount();
    release();
    await settleTasks();
    expect(createMarkdownEditor).not.toHaveBeenCalled();
  });

  it("keeps the text on the page and says what to do when the source editor does not load", async () => {
    source.load.mockRejectedValue(new TypeError("Failed to fetch dynamically imported module: https://cms.example/assets/markdown-source.js"));
    const { container } = editor();
    await settleTasks();
    expect(screen.getByRole("alert")).toHaveTextContent(/^The editor for this text did not load\. Check your connection, then reload the page\. What you typed is kept\./);
    expect(container.textContent).not.toContain("https://");
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
    expect(container.querySelector(".sg-content-markdown-editor__waiting")).toHaveTextContent("一行目 二行目");
  });
});
