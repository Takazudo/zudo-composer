import { cleanup, fireEvent, render, screen, settle, within } from './test/render';
import './components/overlay/__tests__/overlay-test-environment';
import { createTemporaryWorkspaceProviders, type TemporaryWorkspaceProviders } from './test/workspace-providers';
import { webcrypto } from 'node:crypto';
import { createEmptySiteProject, computeSiteProjectRevision } from './app/empty-site-project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { createProductionProviderIntegration } from './app/provider-integration';

const hosts: TemporaryWorkspaceProviders[] = [];

/** One temporary host project per render, torn down with the test. */
async function renderApp() {
  const project = await createTemporaryWorkspaceProviders();
  hosts.push(project);
  const integration = createProductionProviderIntegration({ createProviders: project.createProviders, assetProvider: null });
  // Seeding writes real files, which is slower than the queries below wait for.
  // The workspace being ready is a precondition of these assertions, not one of
  // the things they are testing.
  await integration.initialization.initialize();
  return render(<App integration={integration} />);
}

describe('App', () => {
  afterEach(async () => {
    cleanup();
    await Promise.all(hosts.splice(0).map((value) => value.dispose()));
    window.history.replaceState(null, '', '/');
    document.documentElement.removeAttribute('data-theme-preference');
    document.documentElement.removeAttribute('data-theme');
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  async function emptyHost() {
    const host = await createTemporaryWorkspaceProviders();
    hosts.push(host);
    vi.stubGlobal('crypto', webcrypto);
    const integration = createProductionProviderIntegration({ project: null, createProviders: host.createProviders, assetProvider: null });
    return { host, integration };
  }

  it('says whether the source or the stored data keeps a project from opening', async () => {
    const { host } = await emptyHost();
    const invalid = createEmptySiteProject('Invalid');
    invalid.activeSitemap.recordId = 'missing';
    render(<App integration={createProductionProviderIntegration({ project: invalid, sourceRevision: '0'.repeat(64), createProviders: host.createProviders, assetProvider: null })} />);
    await screen.findByRole('heading', { level: 1, name: 'The site could not be opened' });
    expect(screen.getByRole('alert')).toHaveTextContent(/activeSitemap/);
    expect(screen.queryByRole('button', { name: 'Open a fresh copy' })).toBeNull();
    cleanup();
    const { integration } = await emptyHost();
    const retry = vi.fn(integration.initialization.retry);
    render(<App integration={{ ...integration, initialization: { ...integration.initialization, initialize: async () => { throw new Error('Disk read denied'); }, retry } }} />);
    await screen.findByRole('heading', { level: 1, name: 'The project could not be opened' });
    expect(screen.getByRole('alert')).toHaveTextContent('Disk read denied');
    expect(screen.getByRole('button', { name: 'Open a fresh copy' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    await screen.findByRole('heading', { level: 1, name: 'There is no site to edit yet' });
    expect(screen.queryByRole('button', { name: 'Open a fresh copy' })).toBeNull();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('keeps an explicitly activated source on the existing workspace path', async () => {
    const { host } = await emptyHost();
    const project = createEmptySiteProject('Activated');
    const integration = createProductionProviderIntegration({ project, sourceRevision: await computeSiteProjectRevision(project), createProviders: host.createProviders, assetProvider: null });
    render(<App integration={integration} />);
    await screen.findByRole('heading', { level: 1, name: 'Home' });
    expect(await integration.getCurrentSiteProject()).toMatchObject({ status: 'ready', project: { name: 'Activated' } });
  });

  it.each([
    ['/', 'Home', 'Sitemap'],
    ['/sitemapper', 'Home', 'Sitemap'],
    ['/content', 'Home content', 'Content'],
    ['/composer', 'Home', 'Compositions'],
    ['/mapping', 'Home page mapping', null],
    ['/assets', 'Assets', 'Assets'],
  ])('opens %s directly, with one heading that says what is open', async (route, title, destination) => {
    window.history.replaceState(null, '', route);
    await renderApp();
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(Array.from(nav.querySelectorAll('a[aria-current="page"]'), (link) => link.textContent)).toEqual(destination === null ? [] : [destination]);
  });

  it('comes back from Assets to the page that was open', async () => {
    window.history.replaceState(null, '', '/sitemapper');
    await renderApp();
    await screen.findByRole('heading', { level: 1, name: 'Home' });
    fireEvent.click(screen.getByRole('link', { name: 'About' }));
    await screen.findByRole('heading', { level: 1, name: 'About' });
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    fireEvent.click(nav.getByRole('link', { name: 'Assets' }));
    await screen.findByRole('heading', { level: 1, name: 'Assets' });
    fireEvent.click(nav.getByRole('link', { name: 'Sitemap' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
  });

  it('says that a build without an Assets provider has no file library, without asking a server', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    window.history.replaceState(null, '', '/assets');
    await renderApp();

    expect(await screen.findByRole('heading', { name: 'Assets' })).toBeInTheDocument();
    expect(screen.getByText(/^This editor has no file library\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upload|new folder/i })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps every preview document on its own isolated entry graph', async () => {
    const main = readFileSync(resolve('src/main.tsx'), 'utf8');
    const visitorBranch = main.indexOf('isSitePath(pathname) || isWorkingPreviewPath(pathname)');
    const liveBranch = main.indexOf('if (isLivePageFrame()) {');
    const hostBranch = main.indexOf('} else if (hostBoundary) {');
    const liveImport = main.indexOf('import("./features/delivery/visitor-entry")');
    const visitorImport = main.lastIndexOf('import("./features/delivery/visitor-entry")');
    const bootstrap = main.indexOf('bootstrapTheme()');
    const previewBranch = main.indexOf('pathname === "/composer/preview"');
    const previewImport = main.indexOf('import("./features/composer/preview/preview-entry")');
    const editor = main.indexOf('openEditor(root');
    expect(liveBranch).toBeGreaterThan(-1);
    // The live page and the visitor document are decided before the theme is
    // bootstrapped: they follow the OS like the published site and never apply
    // the editor's stored preference.
    expect(liveBranch).toBeLessThan(liveImport);
    // An AI proposal is shown in the live frame also where the site draws its own pages.
    expect(liveImport).toBeLessThan(hostBranch);
    expect(hostBranch).toBeLessThan(visitorBranch);
    expect(visitorBranch).toBeLessThan(visitorImport);
    expect(visitorImport).toBeLessThan(bootstrap);
    expect(bootstrap).toBeLessThan(previewBranch);
    expect(previewBranch).toBeLessThan(previewImport);
    expect(previewImport).toBeLessThan(editor);
    // Every document loads the module that opens the editor; the editor itself only where it is opened.
    for (const source of [main, readFileSync(resolve('src/app/open-editor.ts'), 'utf8')]) expect(source).not.toMatch(/^import (?!type ).*(?:\/App|\/opening|\.css)"/m);
  });

  it('leaves every delivery path to the visitor entry instead of rendering it', async () => {
    // `src/main.tsx` mounts `/site*` and `/website-preview*` as their own
    // document, so the authoring App knows neither route any more.
    for (const path of ['/site', '/site/about', '/website-preview']) {
      window.history.replaceState(null, '', path);
      await renderApp();
      expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
      cleanup();
    }
  });
});
