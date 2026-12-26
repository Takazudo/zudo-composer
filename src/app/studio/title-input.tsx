import { getScope, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { externalDraft } from "../../components/reactive";
import { Input, type FieldControl } from "../../components/ui";
import { titlePart } from "../../site-project/page-head";
import "./title-input.css";

/** A page's title, with the part its template puts behind every title. */
export function TitleInput({ field, value, suffix, onInput }: { field: FieldControl; value: ReadonlySignal<string>; suffix?: string; onInput: (next: string) => void }): Child {
  const draft = externalDraft(getScope(), value);
  const input = <Input field={field} type="text" autocomplete="off" modelValue={draft} on:input={(event) => onInput(event.currentTarget.value)}
    on:blur={() => { const own = titlePart(draft.value, suffix); if (suffix && own !== draft.value) onInput(own); }} />;
  return suffix ? (
    <div class="cms-title-field">
      {input}
      <span class="cms-title-tail" title="Fixed by the page template"><LineIcon name="lock-keyhole" size={13} /><span>{suffix.trim()}</span></span>
    </div>
  ) : input;
}
