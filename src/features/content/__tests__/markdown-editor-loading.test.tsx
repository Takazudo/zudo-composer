import { signal } from "@takazudo/zfb/zudo-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, settle, settleTasks } from "../../../test/render";
import { MarkdownEditor } from "../markdown-editor";

const source = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock("../load-markdown-source", () => ({ loadMarkdownSource: source.load }));
afterEach(() => { cleanup(); source.load.mockReset(); });

const editor = (value = signal("一行目\n\n二行目")) => ({ value, ...render(<MarkdownEditor identity="entry:body" label="Body" labelledBy="body" value={value} initialMode="edit" onChange={() => undefined} />) });

describe("a Markdown field before its source editor is there", () => {
  it("shows the text and offers no formatting yet", async () => {
    source.load.mockReturnValue(new Promise(() => undefined));
    const { container, value } = editor();
    await settle();
    const waiting = container.querySelector(".sg-content-markdown-editor__waiting")!;
    expect(waiting.textContent).toBe("一行目\n\n二行目");
    expect(screen.getByRole("button", { name: "Bold" })).toBeDisabled();
    value.value = "書き直した"; await settle();
    expect(waiting.textContent).toBe("書き直した");
    expect(screen.queryByRole("alert")).toBeNull();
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
