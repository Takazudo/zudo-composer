// Brings a page on screen to what its site draws now, by changing only what
// two drawings of it differ in. Everything the page's own scripts did since it
// loaded stays: their listeners, the classes and elements they added, what a
// visitor opened, and the scroll position.

/** Element types that never run, so new text in them is only text. */
const INERT_SCRIPT = /json|text\/plain|text\/template|importmap/i;
/** Parts that a script reads once and then draws itself. */
const TAKEN_OVER = "[data-zfb-island], [data-zfb-island-skip-ssr], template";

/** A page on screen that can become another drawing of itself. */
export interface PagePatcher {
  /**
   * Answers false without touching anything where only a fresh load gives the
   * right page: a script differs, or a part that a script took over or away.
   */
  patch(after: Document): boolean;
}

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
const takenOver = (page: Document) => [...page.querySelectorAll(TAKEN_OVER)].map((part) => part.outerHTML).join("\n");

/** The node on screen that each node of a drawing became. */
type Shown = Map<Node, Node>;

/**
 * Follows `live`, a page just loaded from the HTML that `drawing` holds. The
 * two are matched right now, before the page's own scripts add elements that
 * look like the loaded ones.
 */
export function createPagePatcher(live: Document, drawing: Document): PagePatcher {
  let last = drawing;
  let shown: Shown = new Map();
  match(live.documentElement, drawing.documentElement, shown);
  /** Whether every node that differs is still on the page. */
  const present = (before: Node, after: Node): boolean => before.isEqualNode(after)
    || (shown.get(before)?.isConnected === true && (before.nodeName === "NOSCRIPT" || [...continued(before, after)].every(([node, twin]) => present(twin, node))));
  return {
    patch(after) {
      if (running(last) !== running(after) || takenOver(last) !== takenOver(after) || !present(last.documentElement, after.documentElement)) return false;
      const next: Shown = new Map();
      patchNode(last.documentElement, after.documentElement, { shown, next });
      last = after;
      shown = next;
      return true;
    },
  };
}

function match(live: Node, drawn: Node, shown: Shown): void {
  shown.set(drawn, live);
  // A page that runs scripts holds the inside of this element as plain text.
  if (drawn.nodeName === "NOSCRIPT") return;
  const children = [...live.childNodes];
  const untouched = children.length === drawn.childNodes.length;
  let from = 0;
  for (const node of drawn.childNodes) {
    const key = keyOf(node);
    let at = from;
    while (at < children.length && keyOf(children[at]!) !== key) at += 1;
    if (at === children.length) continue;
    // An early script already added something: the very same node is the one meant.
    if (!untouched) at = Math.max(at, children.findIndex((child, index) => index >= at && child.isEqualNode(node)));
    from = at + 1;
    match(children[at]!, node, shown);
  }
}

interface Step { readonly shown: Shown; readonly next: Shown }

/** Notes the nodes on screen for an equal or a copied part. */
function carry(from: Node, to: Node, nodeOf: (node: Node) => Node | undefined, next: Shown): void {
  const live = nodeOf(from);
  if (live) next.set(to, live);
  for (let a = from.firstChild, b = to.firstChild; a && b; a = a.nextSibling, b = b.nextSibling) carry(a, b, nodeOf, next);
}

function patchNode(before: Node, after: Node, step: Step): void {
  if (before.isEqualNode(after)) { carry(before, after, (node) => step.shown.get(node), step.next); return; }
  const live = step.shown.get(before)!;
  step.next.set(after, live);
  if (live.nodeType !== Node.ELEMENT_NODE) { live.nodeValue = after.nodeValue; return; }
  patchAttributes(live as Element, before as Element, after as Element);
  if (live.nodeName === "NOSCRIPT") live.textContent = (after as Element).innerHTML;
  else patchChildren(live as Element, before, after, step);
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

/** Pairs each child of `after` with the child of `before` it continues: the next one with the same key. */
function continued(before: Node, after: Node): Map<Node, Node> {
  const waiting = new Map<string, Node[]>();
  for (const node of before.childNodes) waiting.set(keyOf(node), [...waiting.get(keyOf(node)) ?? [], node]);
  const pairs = new Map<Node, Node>();
  for (const node of after.childNodes) {
    const twin = waiting.get(keyOf(node))?.shift();
    if (twin) pairs.set(node, twin);
  }
  return pairs;
}

function patchChildren(live: Element, before: Node, after: Node, step: Step): void {
  const { shown, next } = step;
  const page = live.ownerDocument;
  const pairs = continued(before, after);
  const kept = new Set(pairs.values());
  for (const node of before.childNodes) if (!kept.has(node)) (shown.get(node) as ChildNode | undefined)?.remove();
  const own = new Set([...kept].map((node) => shown.get(node)));
  let at = live.firstChild;
  for (const node of [...after.childNodes]) {
    const twin = pairs.get(node);
    const child = twin && shown.get(twin);
    // What a script moved or took away stays where it is.
    if (twin && child?.parentNode !== live) { patchNode(twin, node, step); continue; }
    // So does what a script put between them.
    while (at && at !== child && !own.has(at)) at = at.nextSibling;
    if (!twin || !child) {
      const made = page.importNode(node, true);
      carry(made, node, (copy) => copy, next);
      live.insertBefore(made, at);
      continue;
    }
    if (child === at) at = at.nextSibling; else live.insertBefore(child, at);
    patchNode(twin, node, step);
  }
}
