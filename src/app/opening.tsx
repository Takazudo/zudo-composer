import "../chrome-reset.css";
import "../style.css";
import type { Child } from "@takazudo/zfb/zudo-react";
import { Button } from "../components/ui";
import { mountOwned, type OwnedRoot } from "../runtime";
import { defaultEditorLabels, type EditorLabels } from "./editor-locale";
import { MessagePage } from "./message-page";
import "./opening.css";

/** Shown before the editor's code has arrived and, by the editor, until its project has opened. */
export function OpeningProject({ labels = defaultEditorLabels }: { labels?: EditorLabels } = {}): Child {
  return <MessagePage busy title={labels.opening} />;
}

function OpeningPage({ labels, problem }: { labels: EditorLabels; problem?: string }): Child {
  return (
    <div class="cms-opening">
      {problem === undefined ? <OpeningProject labels={labels} /> : (
        <MessagePage title={labels.openingFailed} actions={<Button variant="primary" on:click={() => window.location.reload()}>{labels.retry}</Button>}>
          <p role="alert">{problem}</p>
        </MessagePage>
      )}
    </div>
  );
}

/** Stands in the place of the editor; with a `problem` it says why there is none. */
export function showOpening(parent: Element, labels: EditorLabels, problem?: string): OwnedRoot {
  return mountOwned(OpeningPage, { labels, ...(problem === undefined ? {} : { problem }) }, { parent, name: "OpeningPage" });
}
