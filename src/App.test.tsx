import { cleanup, fireEvent, render, screen, settle } from './test/render';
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

/** Home is the read-only source structure view. */
const HOME = { name: 'Source structure' } as const;

describe('App', () => {
  afterEach(async () => {
    cleanup();
    await Promise.all(hosts.splice(0).map((value) => value.dispose()));
    window.history.replaceState(null, '', '/');
    document.documentElement.removeAttribute('data-theme-preference');
    document.documentElement.removeAttribute('data-theme');
    window.localStorage.removeItem('zudo-composer-theme');
    window.localStorage.removeItem('zudo-composer-rail');
    vi.unstubAllGlobals();
  });

  async function emptyHost() {
    const host = await createTemporaryWorkspaceProviders();
    hosts.push(host);
    vi.stubGlobal('crypto', webcrypto);
    const integration = createProductionProviderIntegration({ project: null, createProviders: host.createProviders, assetProvider: null });
    return { host, integration };
  }




  it('distinguishes invalid source from storage failures and never offers project creation', async () => {
    const { host } = await emptyHost();
    const invalid = createEmptySiteProject('Invalid');
    invalid.activeSitemap.recordId = 'missing';
    render(<App integration={createProductionProviderIntegration({ project: invalid, sourceRevision: '0'.repeat(64), createProviders: host.createProviders, assetProvider: null })} />);
    await screen.findByText('The activated SiteProject is invalid. Fix the configured source, then retry opening.');
    expect(screen.queryByRole('button', { name: 'Create project' })).not.toBeInTheDocument();
    cleanup();
    const { integration } = await emptyHost();
    const retry = vi.fn(integration.initialization.retry);
    render(<App integration={{ ...integration, initialization: { ...integration.initialization, initialize: async () => { throw new Error('Disk read denied'); }, retry } }} />);
    await screen.findByText(/The workspace could not be read or opened/);
    expect(screen.queryByRole('button', { name: 'Create project' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry opening' }));
    await settle();
    await screen.findByText(/No SiteProject is activated/);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('keeps an explicitly activated source on the existing workspace path', async () => {
    const { host } = await emptyHost();
    const project = createEmptySiteProject('Activated');
    const integration = createProductionProviderIntegration({ project, sourceRevision: await computeSiteProjectRevision(project), createProviders: host.createProviders, assetProvider: null });
    render(<App integration={integration} />);
    await screen.findByRole('main', HOME);
    expect(screen.queryByRole('button', { name: 'Create project' })).not.toBeInTheDocument();
    expect(await integration.getCurrentSiteProject()).toMatchObject({ status: 'ready', project: { name: 'Activated' } });
  });

  // Content is an editor rather than a library page since issue #169, so each
  // route names the landmark that proves the real product mounted rather than
  // assuming every one of them opens on a heading.
  it.each([
    ['/composer', 'heading', 'Compositions', 'Compositions'],
    ['/content', 'region', 'Content types', 'Content'],
    ['/mapping', 'heading', 'Mapping rules', null],
    ['/sitemapper', 'heading', 'Pages', 'Sitemap'],
    ['/assets', 'heading', 'Assets', 'Assets'],
  ])('mounts the real product on direct refresh at %s', async (route, role, name, navLabel) => {
    window.history.replaceState(null, '', route);
    await renderApp();
    expect(await screen.findByRole(role, { name })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Workspace' });
    expect(Array.from(nav.querySelectorAll('a'), (link) => link.textContent)).toEqual(['Sitemap', 'Content', 'Assets', 'Compositions']);
    const current = Array.from(nav.querySelectorAll('a[aria-current="page"]'), (link) => link.textContent);
    expect(current).toEqual(navLabel === null ? [] : [navLabel]);
  });

  it('renders the read-only source structure on Home after initialization', async () => {
    await renderApp();

    const nav = screen.getByRole('navigation', { name: 'Workspace' });
    expect(nav.querySelector('a[aria-current="page"]')).toHaveTextContent('Sitemap');
    expect(await screen.findByRole('main', HOME)).toBeInTheDocument();
  });

  it('keeps the production Assets state truthful without probing a provider', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    window.history.replaceState(null, '', '/assets');
    await renderApp();

    expect(await screen.findByRole('heading', { name: 'Assets' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /upload/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /new folder/i })).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });

  it('supports theme selection, keyboard movement, Escape, outside close, and focus return', async () => {
    await renderApp();

    const trigger = screen.getByRole('button', { name: 'Theme: System' });
    fireEvent.click(trigger);
    await settle();
    const menu = screen.getByRole('menu', { name: 'Theme preference' });
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: 'System' })).toHaveFocus();

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    await settle();
    expect(screen.getByRole('menuitemradio', { name: 'Light' })).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    await settle();
    expect(screen.getByRole('menuitemradio', { name: 'Dark' })).toHaveFocus();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dark' }));
    await settle();
    expect(document.documentElement.dataset.themePreference).toBe('dark');
    expect(screen.queryByRole('menu', { name: 'Theme preference' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Theme: Dark' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Theme: Dark' }));
    await settle();
    fireEvent.pointerDown(document.body);
    await settle();
    expect(screen.queryByRole('menu', { name: 'Theme preference' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Theme: Dark' }));
    await settle();
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Theme preference' }), { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('menu', { name: 'Theme preference' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Theme: Dark' })).toHaveFocus();
  });

  it('leaves notification delivery to the host without collecting data or offering email', async () => {
    await renderApp();
    await screen.findByRole('main', HOME);

    const trigger = screen.getByRole('button', { name: 'Notifications' });
    fireEvent.click(trigger);
    await settle();
    const panel = screen.getByRole('dialog', { name: 'Notifications' });
    expect(panel).toHaveTextContent(/never sends email or other notifications; the host project owns delivery/i);
    expect(panel).not.toHaveTextContent(/planned/i);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    await settle();
    fireEvent.click(screen.getByRole('main', HOME));
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
  });

  it('keeps every preview document on its own isolated entry graph', async () => {
    const main = readFileSync(resolve('src/main.tsx'), 'utf8');
    const visitorBranch = main.indexOf('isSitePath(pathname) || isWorkingPreviewPath(pathname)');
    const visitorImport = main.indexOf('import("./features/delivery/visitor-entry")');
    const bootstrap = main.indexOf('bootstrapTheme()');
    const previewBranch = main.indexOf('pathname === "/composer/preview"');
    const previewImport = main.indexOf('import("./features/composer/preview/preview-entry")');
    const hostStyle = main.indexOf('import("./style.css")');
    const hostApp = main.indexOf('import("./App")');
    expect(visitorBranch).toBeGreaterThan(-1);
    // The visitor document is decided before the theme is bootstrapped: it
    // follows the OS like the published site and never applies the editor's
    // stored preference.
    expect(visitorBranch).toBeLessThan(visitorImport);
    expect(visitorImport).toBeLessThan(bootstrap);
    expect(bootstrap).toBeLessThan(previewBranch);
    expect(previewBranch).toBeLessThan(previewImport);
    expect(previewImport).toBeLessThan(hostStyle);
    expect(hostStyle).toBeLessThan(hostApp);
    expect(main).not.toMatch(/^import .*\.\/App/m);
  });



  it('leaves every delivery path to the visitor entry instead of rendering it', async () => {
    // `src/main.tsx` mounts `/site*` and `/website-preview*` as their own
    // document, so the authoring App knows neither route any more.
    for (const path of ['/site', '/site/about', '/website-preview']) {
      window.history.replaceState(null, '', path);
      await renderApp();
      expect(await screen.findByRole('heading', { name: 'Not found' })).toBeInTheDocument();
      cleanup();
    }
  });
});
