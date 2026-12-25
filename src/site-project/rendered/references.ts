const ORIGIN = "http://site.invalid";
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const ATTRIBUTE = /(?:^|\s)([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const CSS_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const LINKING = new Set(["src", "href", "poster", "content", "data"]);
const EMPTY = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const ENTITY: Record<string, string> = { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">" };

/** A same-site file or page a rendered page refers to, and the components in whose markup it stands. */
export interface DocumentReference {
  readonly path: string;
  readonly nodes: readonly string[];
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (_, name: string) => name[0] === "#"
    ? String.fromCodePoint(name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10))
    : ENTITY[name.toLowerCase()]!);
}

/** Same-site URL pathnames that a page, rendered at `pathname` as visitors open it, references through attributes or CSS `url()`. */
export function documentReferences(html: string, pathname: string): DocumentReference[] {
  const found = new Map<string, Set<string>>();
  const open: { readonly name: string; readonly node: string | undefined }[] = [];
  const add = (raw: string, node: string | undefined) => {
    const value = decodeEntities(raw).trim();
    if (!value || value.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:/i.test(value)) return;
    try {
      const url = new URL(value, ORIGIN + pathname);
      if (url.origin !== ORIGIN) return;
      const path = decodeURIComponent(url.pathname);
      const nodes = found.get(path) ?? new Set();
      if (node !== undefined) nodes.add(node);
      found.set(path, nodes);
    } catch { /* Not a URL the site serves. */ }
  };
  const addStyles = (css: string, node: string | undefined) => { for (const match of css.matchAll(CSS_URL)) add(match[2]!, node); };
  TAG.lastIndex = 0;
  for (let tag = TAG.exec(html); tag; tag = TAG.exec(html)) {
    const name = tag[2]?.toLowerCase();
    if (name === undefined) continue;
    if (tag[1]) {
      const at = open.map((element) => element.name).lastIndexOf(name);
      if (at >= 0) open.length = at;
      continue;
    }
    const attributes = [...tag[3]!.matchAll(ATTRIBUTE)].map((match) => [match[1]!.toLowerCase(), match[2] ?? match[3] ?? match[4] ?? ""] as const);
    const own = attributes.find(([attribute]) => attribute === "data-composer-target")?.[1];
    const node = own === undefined ? open.at(-1)?.node : decodeEntities(own);
    for (const [attribute, value] of attributes) {
      if (attribute === "srcset") for (const candidate of value.split(",")) add(candidate.trim().split(/\s+/)[0] ?? "", node);
      else if (attribute === "style") addStyles(decodeEntities(value), node);
      else if (LINKING.has(attribute)) add(value, node);
    }
    if (EMPTY.has(name) || tag[3]!.endsWith("/")) continue;
    if (name !== "script" && name !== "style") { open.push({ name, node }); continue; }
    const from = TAG.lastIndex;
    const rest = html.slice(from).search(name === "script" ? /<\/script/i : /<\/style/i);
    const end = rest < 0 ? html.length : from + rest;
    if (name === "style") addStyles(html.slice(from, end), node);
    TAG.lastIndex = end;
  }
  return [...found].map(([path, nodes]) => ({ path, nodes: [...nodes] })).sort((left, right) => (left.path < right.path ? -1 : 1));
}
