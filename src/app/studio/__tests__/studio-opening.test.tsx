import { webcrypto } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import "../../../components/overlay/__tests__/overlay-test-environment";
import { App } from "../../../App";
import { activeComponentProvider } from "../../../features/composer/active-pack";
import { createDemoWorkspaceProviders } from "../../../hosted-demo/workspaces";
import { fireEvent, render, screen, waitFor } from "../../../test/render";
import { loadSampleSiteProjectWithAssetLock } from "../../../test/sample-asset-lock";
import { computeSiteProjectRevision } from "../../empty-site-project";
import { createProductionProviderIntegration } from "../../provider-integration";

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  window.history.replaceState(null, "", "/sitemapper");
});

it("goes on saying that the project is opening until its pages are read, and says why when they cannot be", async () => {
  const { project } = await loadSampleSiteProjectWithAssetLock(activeComponentProvider.catalog);
  const integration = createProductionProviderIntegration({
    project, sourceRevision: await computeSiteProjectRevision(project), createProviders: createDemoWorkspaceProviders(), publishedContent: async () => project.providers.content,
  });
  await integration.initialization.initialize();
  let answer!: (failure?: string) => void;
  const read: typeof integration.getCurrentSiteProject = async (options) => {
    const failure = await new Promise<string | undefined>((resolve) => { answer = resolve; });
    return failure === undefined ? integration.getCurrentSiteProject(options) : { status: "error", error: new Error(failure) } as Awaited<ReturnType<typeof integration.getCurrentSiteProject>>;
  };
  render(<App integration={{ ...integration, getCurrentSiteProject: read }} hostedDemo />);
  await waitFor(() => expect(answer).toBeDefined());
  expect(screen.getByText("Opening the project…")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Pages" })).toBeNull();
  answer("The files are away.");
  expect(await screen.findByRole("alert")).toHaveTextContent("The files are away.");
  const again = screen.getByRole("button", { name: "Try again" });
  fireEvent.click(again);
  await waitFor(() => expect(again).toBeDisabled());
  await waitFor(() => { answer(); expect(screen.getByRole("heading", { name: "Pages" })).toBeInTheDocument(); expect(screen.queryByRole("alert")).toBeNull(); });
});
