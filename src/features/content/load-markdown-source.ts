type MarkdownSource = typeof import("./markdown-source");

let loading: Promise<MarkdownSource> | null = null;

/** The source editor is about as big as the rest of the app, so it is a file of its own that is asked for once. */
export function loadMarkdownSource(): Promise<MarkdownSource> {
  loading ??= import("./markdown-source").catch((cause: unknown) => { loading = null; throw cause; });
  return loading;
}
