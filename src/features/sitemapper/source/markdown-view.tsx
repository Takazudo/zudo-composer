import type { Child } from "@takazudo/zfb/zudo-react";
import { parseMarkdown, type Block, type Inline } from "./markdown";

function inline(nodes: readonly Inline[]): Child[] {
  return nodes.map((node) => {
    switch (node.kind) {
      case "text": return node.text;
      case "code": return <code>{node.text}</code>;
      case "strong": return <strong>{inline(node.children)}</strong>;
      case "em": return <em>{inline(node.children)}</em>;
      case "link": return node.external
        ? <a href={node.href} target="_blank" rel="noopener noreferrer">{inline(node.children)}</a>
        : <a href={node.href}>{inline(node.children)}</a>;
    }
  });
}

function block(node: Block): Child {
  switch (node.kind) {
    case "heading": return node.level === 1 ? <h5>{inline(node.children)}</h5> : <h6>{inline(node.children)}</h6>;
    case "paragraph": return <p>{inline(node.children)}</p>;
    case "quote": return <blockquote>{inline(node.children)}</blockquote>;
    case "code": return <pre><code>{node.text}</code></pre>;
    case "list": {
      const items = node.items.map((item) => <li data-task={item.checked === null ? null : String(item.checked)}>
        {item.checked === null ? null : <span class="cms-source-markdown__task" role="img" aria-label={item.checked ? "Done" : "To do"}>{item.checked ? "\u2611" : "\u2610"}</span>}
        {inline(item.children)}
      </li>);
      return node.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
  }
}

/** Read-only Markdown for page notes. Text is rendered as nodes, never as HTML. */
export function MarkdownView({ text, class: className }: { text: string; class?: string }): Child {
  return <div class={className ? `cms-source-markdown ${className}` : "cms-source-markdown"}>{parseMarkdown(text).map(block)}</div>;
}
