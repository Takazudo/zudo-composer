import type { Child } from "@takazudo/zfb/zudo-react";
import type { StudioState } from "./studio-state";

/** Marks what has changes visitors do not see yet. Drafts in a CMS are the team's, so they are not called local. */
export function DraftDot({ studio }: { studio: Pick<StudioState, "publishing"> }): Child {
  const label = studio.publishing ? "Draft" : "Local draft";
  return <i class="cms-draft-dot" role="img" aria-label={label} title={label} />;
}
