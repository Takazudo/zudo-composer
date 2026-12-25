// Brings a page on screen to what its site draws now, by changing only what
// two drawings of it differ in. Everything the page's own scripts did since it
// loaded stays: their listeners, the classes and elements they added, what a
// visitor opened, and the scroll position.

/** Element types that never run, so new text in them is only text. */
const INERT_SCRIPT = /json|text\/plain|text\/template|importmap/i;

/** What identifies a node among its siblings. */
function keyOf(node: Node): string {
  if (node.nodeType !== Node.ELEMENT_NODE) return node.nodeName;
  const element = node as Element;
  const name = element.nodeName;
  const target = element.getAttribute("data-composer-target");
  if (target) return `${name} target ${target}`;
  if (element.id) return `${name} id ${element.id}`;
  if (name === "META") return `${name} ${["name", "property", "http-equiv"].map((attribute) => element.getAttribute(attribute)).find(Boolean) ?? ""}`;
  if (name === "LINK") return `${name} ${element.getAttribute("rel")} ${element.getAttribute("href")}`;
  return name;
}

const running = (page: Document) => [...page.scripts].filter((script) => !INERT_SCRIPT.test(script.type)).map((script) => script.outerHTML).join("\n");
const islands = (page: Document) => [...page.querySelectorAll("[data-zfb-island], [data-zfb-island-skip-ssr]")].map((island) => island.outerHTML).join("\n");

/**
 * Changes `live`, which was loaded as `before`, into `after`. Answers false
 * without touching anything where only a fresh load gives the right page:
 * a script or a part that a script took over differs.
 */
export function patchPage(live: Document, before: Document, after: Document): boolean {
  if (running(before) !== running(after) || islands(before) !== islands(after)) return false;
  patchNode(live.documentElement, before.documentElement, after.documentElement);
  return true;
}

function patchNode(live: Node, before: Node, after: Node): void {
  if (before.isEqualNode(after)) return;
  if (live.nodeType !== Node.ELEMENT_NODE) { live.nodeValue = after.nodeValue; return; }
  patchAttributes(live as Element, before as Element, after as Element);
  // A page that runs scripts holds the inside of this element as plain text.
  if (live.nodeName === "NOSCRIPT") live.textContent = (after as Element).innerHTML;
  else patchChildren(live as Element, before as Element, after as Element);
}

function patchAttributes(live: Element, before: Element, after: Element): void {
  for (const { name } of before.attributes) if (!after.hasAttribute(name) && name !== "class" && name !== "style") live.removeAttribute(name);
  for (const attribute of after.attributes) {
    if (attribute.name === "class" || attribute.name === "style" || before.getAttribute(attribute.name) === attribute.value) continue;
    live.setAttributeNodeNS(live.ownerDocument.importNode(attribute, true));
  }
  for (const name of before.classList) if (!after.classList.contains(name)) live.classList.remove(name);
  for (const name of after.classList) if (!before.classList.contains(name)) live.classList.add(name);
  if (before.getAttribute("style") !== after.getAttribute("style")) patchStyle(live as HTMLElement, (before as HTMLElement).style, (after as HTMLElement).style);
}

function patchStyle(live: HTMLElement, before: CSSStyleDeclaration, after: CSSStyleDeclaration): void {
  for (const name of before) if (!after.getPropertyValue(name)) live.style.removeProperty(name);
  for (const name of after) {
    const value = after.getPropertyValue(name), priority = after.getPropertyPriority(name);
    if (before.getPropertyValue(name) !== value || before.getPropertyPriority(name) !== priority) live.style.setProperty(name, value, priority);
  }
}

/** Which live child was loaded as which child of `before`; null when a script took some of them away. */
function loadedAs(live: Element, before: Element): Map<Node, ChildNode> | null {
  const found = new Map<Node, ChildNode>();
  let at = live.firstChild;
  for (const node of before.childNodes) {
    const key = keyOf(node);
    while (at && keyOf(at) !== key) at = at.nextSibling;
    if (!at) return null;
    found.set(node, at);
    at = at.nextSibling;
  }
  return found;
}

/** Pairs each child of `after` with the child of `before` it continues: the next one with the same key. */
function continued(before: Element, after: Element): Map<Node, Node> {
  const waiting = new Map<string, Node[]>();
  for (const node of before.childNodes) waiting.set(keyOf(node), [...waiting.get(keyOf(node)) ?? [], node]);
  const pairs = new Map<Node, Node>();
  for (const node of after.childNodes) {
    const twin = waiting.get(keyOf(node))?.shift();
    if (twin) pairs.set(node, twin);
  }
  return pairs;
}

function patchChildren(live: Element, before: Element, after: Element): void {
  const page = live.ownerDocument;
  const own = loadedAs(live, before);
  if (!own) { live.replaceChildren(...[...after.childNodes].map((node) => page.importNode(node, true))); return; }
  const pairs = continued(before, after);
  const kept = new Set(pairs.values());
  for (const [node, child] of own) if (!kept.has(node)) { child.remove(); own.delete(node); }
  const known = new Set<Node>(own.values());
  let at = live.firstChild;
  for (const node of [...after.childNodes]) {
    const twin = pairs.get(node);
    const child = twin && own.get(twin);
    // What a script put between them keeps its place.
    while (at && at !== child && !known.has(at)) at = at.nextSibling;
    if (!child) { live.insertBefore(page.importNode(node, true), at); continue; }
    if (child === at) at = at.nextSibling; else live.insertBefore(child, at);
    patchNode(child, twin, node);
  }
}
