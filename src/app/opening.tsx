import "../chrome-reset.css";
import "../style.css";
import type { Child } from "@takazudo/zfb/zudo-react";
import { Button } from "../components/ui";
import { mountOwned, type OwnedRoot } from "../runtime";
import { MessagePage } from "./message-page";
import "./opening.css";

/** Shown before the editor's code has arrived and, by the editor, until its project has opened. */
export function OpeningProject(): Child {
  return <MessagePage busy title="Opening the project…" />;
}

function OpeningPage({ problem }: { problem?: string }): Child {
  return (
    <div class="cms-opening">
      {problem === undefined ? <OpeningProject /> : (
        <MessagePage title="The editor could not be opened" actions={<Button variant="primary" on:click={() => window.location.reload()}>Try again</Button>}>
          <p role="alert">{problem}</p>
        </MessagePage>
      )}
    </div>
  );
}

/** Stands in the place of the editor; with a `problem` it says why there is none. */
export function showOpening(parent: Element, problem?: string): OwnedRoot {
  return mountOwned(OpeningPage, { ...(problem === undefined ? {} : { problem }) }, { parent, name: "OpeningPage" });
}
