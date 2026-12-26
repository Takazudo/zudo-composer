import { computed, getScope, signal, type Child, type Ref } from "@takazudo/zfb/zudo-react";
import type { ProductionProviderIntegration } from "../../app/provider-integration";
import { contentAiCandidateDigest, type ContentAiProposal } from "../../content/editorial";
import type { SiteProject } from "../../site-project";
import type { SiteCompiledRoute } from "../../site-project/compiler";
import { livePageHref, livePageRequest, postLivePage, readLivePageReply } from "../delivery/live-page-protocol";
import { loadWorkingPreviewSnapshot } from "../delivery/working-preview";
import { pageProblem } from "./ai-page-check";
import type { EntryAi } from "./ai-session";

type Prepared =
  | { readonly status: "preparing" }
  | { readonly status: "ready"; readonly route: SiteCompiledRoute }
  | { readonly status: "failed" | "blocked"; readonly message: string };

/** The working project with only this Entry's values replaced by the validated candidate. */
function withCandidate(project: SiteProject, proposal: ContentAiProposal): SiteProject {
  const next = structuredClone(project);
  const provider = next.providers.content.find((item) => item.id === proposal.entry.providerId);
  const entry = provider?.entries.find((item) => item.id === proposal.entry.recordId && item.modelId === proposal.entry.modelId);
  if (!entry) throw new Error("The Entry is not part of this site's project.");
  entry.values = structuredClone(proposal.candidate) as typeof entry.values;
  return next;
}

async function pageOf(proposal: ContentAiProposal, integration: ProductionProviderIntegration): Promise<Prepared> {
  // The candidate drawn here must be the one the proposal's digest names.
  const digest = await contentAiCandidateDigest({ entry: proposal.entry, expected: proposal.expected, candidate: proposal.candidate, validationPolicy: proposal.validationPolicy });
  if (digest !== proposal.candidateDigest) return { status: "failed", message: "The text does not match the proposal it came from." };
  const compiled = await loadWorkingPreviewSnapshot(integration, undefined, (project) => withCandidate(project, proposal));
  if (compiled.status !== "ready") return { status: "blocked", message: compiled.message };
  const { providerId, modelId, recordId } = proposal.entry;
  const route = compiled.build.routes.find(({ selectedEntry: shown }) => shown?.providerId === providerId && shown.modelId === modelId && shown.recordId === recordId);
  return route ? { status: "ready", route } : { status: "blocked", message: "No page shows this entry on its own." };
}

/** The page is here to be read: its links and forms lead nowhere. */
function stay(event: Event): void {
  if (event.type === "submit" || (event.target as Element | null)?.closest("a[href]")) event.preventDefault();
}

/**
 * The proposal's exact candidate on the site page that shows it: the working
 * project is compiled as the website preview does, with only this Entry's
 * validated candidate laid over it in memory. Nothing is saved. Every drawing
 * starts a new render token, and only a page that shows this very drawing with
 * all its images and fonts makes Apply available. One frame belongs to one
 * proposal: a new proposal mounts a new frame.
 */
export function ContentAiCandidateFrame({ ai, proposal, integration }: { ai: EntryAi; proposal: ContentAiProposal; integration: ProductionProviderIntegration }): Child {
  const scope = getScope();
  const frame: Ref<HTMLIFrameElement> = { current: null };
  const prepared = signal<Prepared>({ status: "preparing" });
  let listening = false;
  let token = 0;
  const draw = () => {
    token = ai.beginCandidateRender(proposal.id);
    const page = prepared.value;
    const target = frame.current?.contentWindow;
    if (page.status === "failed" || page.status === "blocked") ai.recordCandidateRender(token, proposal.id, page);
    else if (page.status === "ready" && listening && target) postLivePage(target, livePageRequest({ revision: token, pathname: page.route.pathname, title: page.route.displayTitle, composition: page.route.composition }));
  };
  const check = async (page: Document, own: number) => {
    const problem = await pageProblem(page);
    if (scope.abortSignal.aborted) return;
    ai.recordCandidateRender(own, proposal.id, problem === null ? { status: "ready", digest: proposal.candidateDigest } : { status: "failed", message: problem });
  };
  scope.onActivate(() => {
    const receive = (event: MessageEvent) => {
      const reply = readLivePageReply(event, frame.current?.contentWindow ?? null);
      const page = frame.current?.contentDocument;
      if (!reply || !page) return;
      if (reply.type === "shown") {
        if (reply.revision === token) void check(page, token);
        return;
      }
      listening = true;
      for (const type of ["click", "submit"]) page.addEventListener(type, stay, { capture: true });
      draw();
    };
    window.addEventListener("message", receive);
    draw();
    void pageOf(proposal, integration).catch((cause: unknown): Prepared => ({ status: "failed", message: cause instanceof Error ? cause.message : "The page could not be put together." })).then((page) => {
      if (scope.abortSignal.aborted) return;
      prepared.value = page;
      draw();
    });
    return () => window.removeEventListener("message", receive);
  });
  const note = computed(() => {
    const page = prepared.value;
    return page.status === "ready" ? `The page ${page.route.pathname} with this text. Nothing is saved.` : page.status === "preparing" ? "Putting the page together…" : page.message;
  });
  return (
    <div class="cms-ai__page" role="group" aria-label="Page with the proposal">
      <p class="cms-ai__note">{note}</p>
      <iframe ref={frame} title="Page with the proposal" src={livePageHref("/")} />
    </div>
  );
}
