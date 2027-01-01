// A reviewed editor-only module. Keep styles inside the supplied root.
export async function mount(root, context) {
  const { prefix, url, signal } = context;
  const element = (parent, tag, text = "") => {
    const node = root.ownerDocument.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  element(root, "style", `
    * { box-sizing: border-box; }
    main { display: flex; font-size: 14px; line-height: 1.55; }
    nav { width: clamp(120px, 22vw, 250px); background: var(--color-rail); border-right: 1px solid var(--color-border); }
    nav, section { padding: clamp(12px, 2vw, 28px); overflow: auto; }
    section { flex: 1; min-width: 0; }
    h1 { font-size: 20px; font-weight: 620; margin: 0 0 20px; }
    a { color: var(--color-accent); display: block; padding: 8px 0; }
    input { display: block; font: inherit; max-width: 100%; padding: 6px; margin-block: 6px 16px; }
    input, dialog { color: var(--color-fg); border: 1px solid var(--color-border-strong); border-radius: var(--radius); background: var(--color-surface); }
    dialog::backdrop { background: #0005; }
    dialog footer { display: flex; gap: 12px; }
  `);
  const rail = element(root, "nav");
  rail.setAttribute("aria-label", "Inventory");
  element(rail, "strong", "Inventory");
  element(rail, "a", "All items").href = prefix;
  const section = element(root, "section");
  const id = url.pathname.slice(prefix.length + 1);
  const items = await context.request("list");
  if (signal.aborted) return;
  if (!id) {
    element(section, "h1", "Stock levels");
    const filter = element(element(section, "label", "Filter items"), "input");
    const list = element(section, "div");
    const draw = () => {
      list.replaceChildren();
      for (const item of items.filter(row => row.label.toLowerCase().includes(filter.value.toLowerCase()))) {
        element(list, "a", item.label + " · " + item.count).href = prefix + "/" + encodeURIComponent(item.id);
      }
      if (!list.childElementCount) element(list, "p", "No items found.");
    };
    filter.addEventListener("input", draw, { signal });
    root.addEventListener("keydown", event => {
      if (event.key === "/" && event.target !== filter) { event.preventDefault(); filter.focus(); }
    }, { signal });
    draw();
    return;
  }
  const item = items.find(row => encodeURIComponent(row.id) === id);
  if (!item) { element(section, "h1", "Item not found"); return; }
  element(section, "h1", item.label);
  const count = element(element(section, "label", "Quantity"), "input");
  count.type = "number";
  count.min = "0";
  count.required = true;
  count.value = String(item.count);
  count.disabled = !context.grants.includes("stock.write");
  if (count.disabled) return;
  count.addEventListener("input", () => context.setUnsaved(count.value !== String(item.count)), { signal });
  const status = element(section, "p");
  status.setAttribute("role", "status");
  const dialog = element(section, "dialog");
  dialog.setAttribute("aria-label", "Confirm quantity");
  const question = element(dialog, "p");
  const actions = element(dialog, "footer");
  context.button(actions, "Cancel", () => dialog.close());
  context.button(actions, "Confirm", async () => {
    const next = count.valueAsNumber;
    dialog.close();
    count.disabled = true;
    try {
      const result = await context.request("update", { id, count: next, revision: item.revision });
      if (result.conflict) { status.textContent = "Quantity changed elsewhere. Check the new quantity before saving."; return; }
      Object.assign(item, result);
      context.setUnsaved(false);
      status.textContent = "Saved.";
    } catch { status.textContent = "Could not save this change."; }
    finally { count.disabled = false; }
  }, "primary");
  context.button(section, "Save", () => {
    if (!count.disabled && count.reportValidity()) {
      question.textContent = "Set quantity to " + count.value + "?";
      dialog.showModal();
    }
  }, "primary");
  return () => { if (dialog.open) dialog.close(); };
}
