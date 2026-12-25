// A small Markdown subset for page notes: headings, paragraphs, lists, task items,
// quotes, code blocks, and inline strong, emphasis, code and links. It parses to a
// plain tree that the view renders as nodes, so note text is never parsed as HTML.
// The link rule follows zudo-website-planner (markdown/render.ts) at Takazudo/zudo-website-planner@438e9e3a.

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong" | "em"; children: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "link"; href: string; external: boolean; children: Inline[] };

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; children: Inline[] }
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "list"; ordered: boolean; items: { checked: boolean | null; children: Inline[] }[] }
  | { kind: "quote"; children: Inline[] }
  | { kind: "code"; text: string };

const ALLOWED_SCHEMES = new Set(["http", "https", "mailto"]);

/** http, https and mailto URLs, and scheme-less relative or hash links; anything else is dropped. */
export function safeLink(raw: string): { href: string; external: boolean } | null {
  // Browsers drop whitespace and control characters while parsing a URL ("java\tscript:" is javascript:).
  const href = [...raw].filter((char) => { const code = char.charCodeAt(0); return code > 0x20 && (code < 0x7f || code > 0x9f); }).join("");
  if (!href || href.includes("\\")) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href);
  if (scheme) return ALLOWED_SCHEMES.has(scheme[1]!.toLowerCase()) ? { href, external: !/^mailto:/i.test(href) } : null;
  const head = href.split(/[/?#]/, 1)[0]!;
  if (head.includes(":") || head.includes("&")) return null;
  return { href, external: href.startsWith("//") };
}

export function parseInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const flush = () => { if (plain) { out.push({ kind: "text", text: plain }); plain = ""; } };
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at);
    const code = /^`([^`]+)`/.exec(rest);
    const strong = depth < 4 ? /^\*\*(?=\S)([\s\S]*?\S)\*\*/.exec(rest) : null;
    const em = depth < 4 ? /^[*_](?=\S)([^*_]*?\S)[*_]/.exec(rest) : null;
    const link = depth < 4 ? /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest) : null;
    if (code) { flush(); out.push({ kind: "code", text: code[1]! }); at += code[0].length; }
    else if (strong) { flush(); out.push({ kind: "strong", children: parseInline(strong[1]!, depth + 1) }); at += strong[0].length; }
    else if (em) { flush(); out.push({ kind: "em", children: parseInline(em[1]!, depth + 1) }); at += em[0].length; }
    else if (link) {
      flush();
      const target = safeLink(link[2]!);
      const children = parseInline(link[1]!, depth + 1);
      if (target) out.push({ kind: "link", ...target, children });
      else out.push(...children);
      at += link[0].length;
    } else { plain += text[at]; at++; }
  }
  flush();
  return out;
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const endParagraph = () => {
    if (paragraph.length) blocks.push({ kind: "paragraph", children: parseInline(paragraph.join(" ")) });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (/^\s*```/.test(line)) {
      endParagraph();
      const body: string[] = [];
      while (++index < lines.length && !/^\s*```/.test(lines[index]!)) body.push(lines[index]!);
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      endParagraph();
      blocks.push({ kind: "heading", level: Math.min(3, heading[1]!.length) as 1 | 2 | 3, children: parseInline(heading[2]!.trim()) });
      continue;
    }
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      endParagraph();
      const ordered = /\d/.test(item[1]!);
      const last = blocks.at(-1);
      const list = last?.kind === "list" && last.ordered === ordered ? last : null;
      const task = /^\[([ xX])\]\s+(.*)$/.exec(item[2]!);
      const entry = { checked: task ? task[1] !== " " : null, children: parseInline(task ? task[2]! : item[2]!) };
      if (list) list.items.push(entry);
      else blocks.push({ kind: "list", ordered, items: [entry] });
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      endParagraph();
      const last = blocks.at(-1);
      if (last?.kind === "quote") last.children.push({ kind: "text", text: " " }, ...parseInline(quote[1]!));
      else blocks.push({ kind: "quote", children: parseInline(quote[1]!) });
      continue;
    }
    if (!line.trim()) { endParagraph(); continue; }
    paragraph.push(line.trim());
  }
  endParagraph();
  return blocks;
}
