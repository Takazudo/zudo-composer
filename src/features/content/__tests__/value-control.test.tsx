import { signal, type Signal } from "@takazudo/zfb/zudo-react";
import type { JsonValue } from "@zudo-composer/component-contract";
import { describe, expect, it, vi } from "vitest";
import type { ContentFieldDefinition, ContentValueSchema } from "../../../content/model";
import { fireEvent, render, settle } from "../../../test/render";
import type { ContentAssetCatalogItem, ReferenceEntry } from "../field-services";
import { ValueControl, type ValueControlProps } from "../value-control";

const target = { providerId: "content", recordId: "topic" };
const ref = (recordId: string) => ({ providerId: "content", modelId: "topic", recordId });
const field = (key: string, schema: ContentValueSchema, label = key): ContentFieldDefinition => ({ id: key, key, label, required: false, ...schema } as ContentFieldDefinition);

const file: ContentAssetCatalogItem = {
  providerId: "files", assetId: "brush", label: "brush.jpg", versionId: "a".repeat(64), fileName: "brush.jpg", mimeType: "image/jpeg", byteLength: 2048,
  url: "/uploaded-assets/brush.jpg", authoringUrl: "/uploaded-assets/brush.jpg?version=1", createdAt: "2026-01-01T00:00:00.000Z", state: "active",
};

function show(schema: ContentValueSchema, first: JsonValue | undefined, options: Partial<ValueControlProps> = {}, entries: Signal<readonly ReferenceEntry[]> = signal([])) {
  const value = signal<JsonValue | undefined>(first);
  const onUnreadable = vi.fn();
  const notify = vi.fn();
  const context = { services: { references: () => entries.value, assetAssets: async () => [file] }, notify };
  const view = render(<ValueControl schema={schema} name="Value" value={value} context={context} onChange={(next) => { value.value = next; }} onUnreadable={onUnreadable} {...options} />);
  return { value, onUnreadable, notify, ...view };
}
const input = (element: Element, typed: string) => fireEvent.input(element, { target: { value: typed } });
/** Text such as "1e", which a browser keeps in the box and hands out as nothing. */
const mistype = (element: Element) => {
  Object.defineProperty(element, "validity", { configurable: true, value: { badInput: true } });
  input(element, "");
  Object.defineProperty(element, "validity", { configurable: true, value: { badInput: false } });
};
const choose = (element: Element, picked: string) => fireEvent.change(element, { target: { value: picked } });

describe("a control for one value", () => {
  it("writes text as typed and follows a change from elsewhere", async () => {
    const { value, getByRole } = show({ kind: "text" }, "Before");
    const box = getByRole("textbox", { name: "Value" }) as HTMLInputElement;
    expect([box.tagName, box.value]).toEqual(["INPUT", "Before"]);
    input(box, "After");
    expect(value.value).toBe("After");
    value.value = "From elsewhere";
    await settle();
    expect(box.value).toBe("From elsewhere");
  });

  it("gives long text a larger box", () => {
    const rows = (schema: ContentValueSchema, text: string) => { const box = show(schema, text).container.querySelector("textarea"); return box ? box.rows : null; };
    expect(rows({ kind: "text" }, "Short")).toBeNull();
    expect(rows({ kind: "text" }, "x".repeat(81))).toBe(3);
    expect(rows({ kind: "long-text" }, "Short")).toBe(4);
    expect(rows({ kind: "long-text" }, "x".repeat(141))).toBe(7);
  });

  it("offers the addresses other Entries use", () => {
    const { container, value } = show({ kind: "url" }, undefined, { suggestions: ["https://example.com/a", "/about"] });
    const box = container.querySelector("input")!;
    expect(box.getAttribute("inputmode")).toBe("url");
    expect([...container.querySelector(`datalist#${CSS.escape(box.getAttribute("list")!)}`)!.children].map((option) => option.getAttribute("value"))).toEqual(["https://example.com/a", "/about"]);
    input(box, "/about");
    expect(value.value).toBe("/about");
    expect(show({ kind: "url" }, "/").container.querySelector("datalist, [list]")).toBeNull();
  });

  it("keeps a phone's keyboard from capitalizing or correcting an address", () => {
    const hints = (schema: ContentValueSchema) => { const box = show(schema, "").container.querySelector("input")!; return ["autocapitalize", "autocorrect", "spellcheck"].map((name) => box.getAttribute(name)); };
    expect(hints({ kind: "slug" })).toEqual(["none", "off", "false"]);
    expect(hints({ kind: "url" })).toEqual(["none", "off", "false"]);
    expect(hints({ kind: "text" })).toEqual([null, null, null]);
  });

  it("writes a number, or nothing once it is emptied", () => {
    const { value, container } = show({ kind: "number" }, 3, { from: 1 });
    const box = container.querySelector("input")!;
    expect([box.type, box.min, box.step, box.value]).toEqual(["number", "1", "1", "3"]);
    input(box, "12");
    expect(value.value).toBe(12);
    input(box, "");
    expect(value.value).toBeUndefined();
  });

  it("leaves a date alone while the author changes one part of it", async () => {
    const list = { kind: "list", item: { kind: "date" } } as ContentValueSchema;
    const group = { kind: "object", fields: [field("day", { kind: "date" })] } as unknown as ContentValueSchema;
    for (const [schema, first, emptied] of [[{ kind: "date" }, "2026-01-31", undefined], [list, ["2026-01-31"], [""]], [group, { day: "2026-01-31" }, undefined]] as const) {
      const { value, container, unmount } = show(schema as ContentValueSchema, first as JsonValue);
      const box = container.querySelector("input")!;
      input(box, "");
      // An Entry holds no empty text.
      if (value.value === "") value.value = undefined;
      const rewritten = vi.spyOn(HTMLInputElement.prototype, "value", "set");
      await settle();
      expect(value.value).toEqual(emptied);
      expect(rewritten).not.toHaveBeenCalled();
      rewritten.mockRestore();
      unmount();
    }
  });

  it("leaves a yes or no unset until the author chooses", () => {
    const { value, getByRole } = show({ kind: "boolean" }, undefined);
    const box = getByRole("combobox", { name: "Value" }) as HTMLSelectElement;
    expect([...box.options].map((option) => option.text)).toEqual(["Not set", "Yes", "No"]);
    expect(box.value).toBe("");
    choose(box, "false");
    expect(value.value).toBe(false);
    choose(box, "");
    expect(value.value).toBeUndefined();
  });

  it("takes one of the declared choices", () => {
    const { value, getByRole } = show({ kind: "choice", options: [{ value: "a", label: "First" }, { value: "b", label: "Second" }] }, "gone");
    const box = getByRole("combobox") as HTMLSelectElement;
    expect(box.value).toBe("");
    choose(box, "b");
    expect(value.value).toBe("b");
  });
});

describe("a control for other Entries", () => {
  const topics: ReferenceEntry[] = [{ ref: ref("exams"), label: "Exams", draft: false }, { ref: ref("fees"), label: "Fees", draft: true }];

  it("names one Entry, says which are drafts and keeps a missing one visible", async () => {
    const entries = signal<readonly ReferenceEntry[]>(topics);
    const { value, getByRole } = show({ kind: "reference", target }, ref("gone"), {}, entries);
    const box = () => getByRole("combobox") as HTMLSelectElement;
    expect([...box().options].map((option) => option.text)).toEqual(["Select an option", "Exams", "Fees · Draft", "Missing entry · gone"]);
    choose(box(), "fees");
    expect(value.value).toEqual(ref("fees"));
    entries.value = [{ ...topics[0]!, label: "Entrance exams" }, topics[1]!];
    await settle();
    expect([...box().options].map((option) => option.text)).toEqual(["Select an option", "Entrance exams", "Fees · Draft"]);
    choose(box(), "");
    expect(value.value).toBeUndefined();
  });

  it("orders several and removes the last one to nothing", async () => {
    const { value, getByRole } = show({ kind: "reference-list", target, ordered: true }, [ref("exams")], {}, signal(topics));
    fireEvent.click(getByRole("checkbox", { name: "Fees · Draft" }));
    await settle();
    fireEvent.click(getByRole("button", { name: "Move Fees up" }));
    expect(value.value).toEqual([ref("fees"), ref("exams")]);
    await settle();
    fireEvent.click(getByRole("button", { name: "Remove Fees" }));
    await settle();
    fireEvent.click(getByRole("button", { name: "Remove Exams" }));
    expect(value.value).toBeUndefined();
  });
});

describe("a control for grouped values", () => {
  const link = { kind: "object", fields: [field("label", { kind: "text" }, "Label"), field("to", { kind: "url" }, "Address")] } as unknown as ContentValueSchema;

  it("edits one part and drops the group once it is empty", async () => {
    const { value, getByRole } = show(link, { label: "Shop" });
    input(getByRole("textbox", { name: "Address" }), "/shop");
    expect(value.value).toEqual({ label: "Shop", to: "/shop" });
    input(getByRole("textbox", { name: "Address" }), "");
    input(getByRole("textbox", { name: "Label" }), "");
    expect(value.value).toBeUndefined();
  });

  it("reports a part that holds no value yet until that part is one again", () => {
    const { value, container, onUnreadable } = show({ kind: "object", fields: [field("price", { kind: "number" }, "Price"), field("stock", { kind: "number" }, "Stock")] } as unknown as ContentValueSchema, { price: 5, stock: 1 });
    const [price, stock] = container.querySelectorAll("input");
    mistype(price!);
    expect(onUnreadable).toHaveBeenLastCalledWith("Price: Enter a number");
    input(stock!, "2");
    expect(value.value).toEqual({ price: 5, stock: 2 });
    expect(onUnreadable).toHaveBeenLastCalledWith("Price: Enter a number");
    mistype(stock!);
    onUnreadable.mockClear();
    input(price!, "6");
    expect(onUnreadable.mock.calls).toEqual([["Stock: Enter a number"]]);
    onUnreadable.mockClear();
    input(stock!, "3");
    expect(value.value).toEqual({ price: 6, stock: 3 });
    expect(onUnreadable).not.toHaveBeenCalled();
  });

  it("keeps the last number of a list row until another one is typed", async () => {
    const { value, container, onUnreadable, getByRole } = show({ kind: "list", item: { kind: "number" } } as ContentValueSchema, [12, 5]);
    const boxes = () => [...container.querySelectorAll("input")];
    input(boxes()[1]!, "");
    await settle();
    expect([value.value, boxes()[1]!.value]).toEqual([[12, 5], ""]);
    expect(onUnreadable).toHaveBeenLastCalledWith("Item 2: Enter a number");
    fireEvent.click(getByRole("button", { name: "Remove Value 1" }));
    await settle();
    expect([value.value, boxes().map((box) => box.value)]).toEqual([[5], ["5"]]);
    onUnreadable.mockClear();
    input(boxes()[0]!, "7");
    expect(value.value).toEqual([7]);
    expect(onUnreadable).not.toHaveBeenCalled();
  });

  it("adds, edits and removes list rows and keeps the focus in the list", async () => {
    const { value, getByRole, getAllByRole } = show({ kind: "list", item: { kind: "text" } } as ContentValueSchema, ["One"]);
    fireEvent.click(getByRole("button", { name: "Add item" }));
    await settle();
    const [, second] = getAllByRole("textbox");
    expect(document.activeElement).toBe(second);
    input(second!, "Two");
    expect(value.value).toEqual(["One", "Two"]);
    fireEvent.click(getByRole("button", { name: "Remove Value 1" }));
    await settle();
    expect(value.value).toEqual(["Two"]);
    expect(document.activeElement).toBe(getByRole("textbox"));
    fireEvent.click(getByRole("button", { name: "Remove Value 1" }));
    await settle();
    expect(value.value).toBeUndefined();
    expect(document.activeElement).toBe(getByRole("button", { name: "Add item" }));
  });
});

describe("a control for a file", () => {
  it("copies its address and says whether that worked", async () => {
    const chosen = { kind: "image", asset: { providerId: "files", assetId: "brush", versionId: file.versionId! }, alt: "A brush", decorative: false, caption: "" };
    const { notify, findByRole } = show({ kind: "asset-use", use: "image" }, chosen);
    const copied: string[] = [];
    const writeText = vi.fn(async (text: string) => { copied.push(text); });
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const copy = await findByRole("button", { name: "Copy address" });
    fireEvent.click(copy);
    await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith("Address copied"));
    expect(copied).toEqual([file.authoringUrl]);
    writeText.mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    fireEvent.click(copy);
    await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith("The browser did not allow copying."));
    vi.unstubAllGlobals();
  });
});
