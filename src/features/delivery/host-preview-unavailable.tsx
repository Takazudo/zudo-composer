import type { Child } from "@takazudo/zfb/zudo-react";
import { savedHostPreviewHref } from "./host-preview-policy";
/** Never imports the component pack or substitutes live state for an immutable release. */
export function HostPreviewBoundary({ kind }: { kind: "working" | "activated" }): Child {
  return kind === "activated"
    ? <main><h1>The released site is not shown here</h1><p>This site draws its own pages. Build it, or open it where it is published, to see what visitors get.</p></main>
    : <main><h1>Pages are shown in the editor</h1><p>This site draws its own pages, so the editor shows them beside what you are writing instead of at an address of their own.</p><a href={savedHostPreviewHref}>Open the editor</a></main>;
}
