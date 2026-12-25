import type { Child } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../../components/icons/line-icon";
import { Dialog } from "../../../components/overlay";
import { socialFieldIds } from "../../../site-project/page-head";
import type { StudioState } from "../studio-state";
import { openMetadata, templateName } from "./metadata-state";

/** What the page's template fixes, and what happens to a field left empty. */
export function TemplateDialog({ studio, onClose }: { studio: StudioState; onClose: () => void }): Child {
  const page = openMetadata(studio).value;
  if (!page) return null;
  const { fields, shared } = page;
  return (
    <Dialog open class="cms-ui" title={`${templateName(fields)} template`} onClose={onClose}>
      <div class="cms-guide">
        <h3><LineIcon name="lock-keyhole" size={16} />Defined in source code</h3>
        <p>
          {fields.suffix ? <>The template adds <b>{fields.suffix.trim()}</b> to the title. Edit the text before the lock.</> : "This template uses the entire title you enter."}
          {shared ? " These fields are shared with the entry." : " The visible page heading is edited separately."}
        </p>
        {fields.keywords === undefined ? null : <><h3>Keywords</h3><p>Leave this empty to omit the keywords tag.</p></>}
        {socialFieldIds(fields).length ? <><h3>Open Graph</h3><p>A page override wins for that field. Otherwise the title and description follow this page, and the image comes from the site.</p></> : null}
        <p>Search and share cards are examples. Each service lays out its own.</p>
      </div>
    </Dialog>
  );
}
