import { computed, Show, type Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import type { StudioState } from "../studio-state";
import "./branch-chip.css";

/** Says that only one branch shows, and brings the rest back. */
export function BranchChip({ studio }: { studio: StudioState }): Child {
  const { branch, showOnly } = studio.map;
  return (
    <Show when={computed(() => branch.value !== undefined)}>{() => (
      <button type="button" class="cms-branch-chip" title="Show every page" on:click={() => showOnly(null)}>
        <span>Only <b>{computed(() => branch.value?.title ?? "")}</b></span><LineIcon name="x" size={14} /><span class="cms-sr-only">Show every page</span>
      </button>
    )}</Show>
  );
}
