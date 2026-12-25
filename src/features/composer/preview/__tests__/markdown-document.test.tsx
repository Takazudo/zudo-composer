import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, settle } from "../../../../test/render";
import { MarkdownDocument } from "../markdown-document";
import { isMarkdownDocument, MARKDOWN_DOCUMENT_SRC, MARKDOWN_READY, MARKDOWN_SHOW } from "../markdown-protocol";

const parent = { postMessage: vi.fn() };

/** `MessageEvent.source` is read-only and jsdom refuses a plain object for it. */
function send(data: unknown, { source = parent as unknown, origin = window.location.origin } = {}): void {
  const event = new MessageEvent("message", { data, origin });
  Object.defineProperty(event, "source", { value: source });
  window.dispatchEvent(event);
}

function Prose({ markdown }: { markdown: string }) {
  return <p>{markdown}</p>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  parent.postMessage.mockReset();
  document.documentElement.removeAttribute("data-theme");
  cleanup();
});

describe("the Markdown field's formatted document", () => {
  it("is asked for by its own address and by no other preview", () => {
    expect(isMarkdownDocument(new URL(MARKDOWN_DOCUMENT_SRC, "https://host.example").search)).toBe(true);
    expect(isMarkdownDocument("")).toBe(false);
  });

  it("tells the editor it is ready, then shows each text and theme it is sent", async () => {
    vi.stubGlobal("parent", parent);
    render(<MarkdownDocument component={Prose} />);
    await settle();
    expect(parent.postMessage).toHaveBeenCalledWith({ type: MARKDOWN_READY }, window.location.origin);

    send({ type: MARKDOWN_SHOW, markdown: "First", theme: "dark" });
    await settle();
    expect(screen.getByText("First")).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");

    send({ type: MARKDOWN_SHOW, markdown: "Second", theme: "light" });
    await settle();
    expect(screen.queryByText("First")).not.toBeInTheDocument();
    expect(screen.getByText("Second")).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("ignores a message from anywhere but the editor that framed it", async () => {
    vi.stubGlobal("parent", parent);
    render(<MarkdownDocument component={Prose} />);
    await settle();
    send({ type: MARKDOWN_SHOW, markdown: "Other window", theme: "dark" }, { source: window });
    send({ type: MARKDOWN_SHOW, markdown: "Other origin", theme: "dark" }, { origin: "https://elsewhere.example" });
    await settle();
    expect(document.querySelector("p")).toHaveTextContent("");
    expect(document.documentElement).not.toHaveAttribute("data-theme");
  });
});
