import { computed, type Child } from "@takazudo/zfb/zudo-react";
import { Dialog } from "../components/overlay";
import { read, type MaybeSignal } from "../components/reactive";
import { SegmentedControl } from "../components/ui";
import { HOSTED_DEMO_NOTICE_TITLE } from "../features/delivery/hosted-demo-notice-copy";
import type { ThemeController, ThemePreference, ThemeSnapshot } from "../theme/theme";

const APPEARANCE = [
  { value: "system", label: "Match system" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" },
] as const satisfies readonly { value: ThemePreference; label: string }[];

export interface HelpDialogProps {
  themeController: ThemeController;
  themeSnapshot: MaybeSignal<ThemeSnapshot>;
  /** What a visitor of a demo has to know. */
  demoCopy?: string | null;
  onResetDemo?: () => void;
  onClose: () => void;
}

/** What each part of the editor is for, its shortcuts, and the settings that need no place of their own. */
export function HelpDialog({ themeController, themeSnapshot, demoCopy = null, onResetDemo, onClose }: HelpDialogProps): Child {
  return (
    <Dialog open class="cms-ui" title="Guide" onClose={onClose}>
      <div class="cms-guide">
        {demoCopy ? <><h3>{HOSTED_DEMO_NOTICE_TITLE}</h3><p>{`${demoCopy} `}{onResetDemo ? <button type="button" class="cms-text-link cms-text-link--danger" on:click={onResetDemo}>Reset this demo</button> : null}</p></> : null}
        <h3>Start with a page</h3>
        <p>Choose Content to edit fields. Metadata appears when the page has fields for it. Structure and Compositions show the layout defined in source code.</p>
        <h3>Look around the map</h3>
        <p>Drag the map to move it. Scroll to move, or hold <kbd>⌘</kbd> or <kbd>Ctrl</kbd> and scroll to zoom. Select a page to open it.</p>
        <h3>Arrange your sidebar</h3>
        <p>Drag any grip in Content or click it to choose a position. Filter to Lists or Singles to move only the matching rows. Add entry is available for lists.</p>
        <h3>Choose an image</h3>
        <p>Assets lists the site’s own files and your uploads. Upload a file there or in Metadata → Open Graph. A social image follows the file you choose. Clear it to use the site default.</p>
        <h3>Edit on the site</h3>
        <p>Open the preview and click a marked area. Drag the editor by its title or resize it from the corner. Turn Edit mode off to follow links. Compare Original and Draft.</p>
        <h3>Saving</h3>
        <p>What you type stays in this browser until you choose Save draft. Composer never sends email or other notifications; the host project owns delivery.</p>
        <h3>Appearance</h3>
        <SegmentedControl label="Appearance" options={APPEARANCE} value={computed(() => read(themeSnapshot).preference)} onChange={(value) => themeController.setPreference(value)} />
        <div class="cms-shortcuts"><kbd>⌘ K</kbd> Search <kbd>/</kbd> Search <kbd>⌘ S</kbd> Save draft <kbd>Esc</kbd> Back</div>
      </div>
    </Dialog>
  );
}
