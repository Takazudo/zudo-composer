const ORIGIN = "http://site.invalid";
const ATTRIBUTE = /\s(src|href|poster|srcset|content|data)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const ENTITY: Record<string, string> = { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">" };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (_, name: string) => name[0] === "#"
    ? String.fromCodePoint(name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10))
    : ENTITY[name.toLowerCase()]!);
}

/** Same-site URL pathnames a rendered page references through attributes or CSS `url()`. */
export function documentReferences(html: string, pathname: string): string[] {
  const found = new Set<string>();
  const add = (raw: string) => {
    const value = decodeEntities(raw).trim();
    if (!value || value.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:/i.test(value)) return;
    try {
      const url = new URL(value, ORIGIN + pathname);
      if (url.origin === ORIGIN) found.add(decodeURIComponent(url.pathname));
    } catch { /* Not a URL the site serves. */ }
  };
  for (const match of html.matchAll(ATTRIBUTE)) {
    const value = match[2] ?? match[3] ?? "";
    if (match[1]!.toLowerCase() === "srcset") for (const candidate of value.split(",")) add(candidate.trim().split(/\s+/)[0] ?? "");
    else add(value);
  }
  for (const match of html.matchAll(CSS_URL)) add(match[2]!);
  return [...found].sort();
}
