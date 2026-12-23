// The published Content read API a source-authority site's code templates and static build fetch. Host code,
// runtime-neutral. It serves only the activated baseline (never working drafts), so a build reads exactly what a
// human published. Every response carries the baseline identity and an ETag, so a build can pin and cache it.
//
// Routes (GET only):
//   /api/content/v1/site                                   identity + projected routes (the template render data)
//   /api/content/v1/models                                 published model definitions
//   /api/content/v1/entries?providerId=&modelId=           published Entries of one model
//   /api/content/v1/entries/<providerId>/<modelId>/<id>    one published Entry
//   /api/content/v1/assets                                 approved asset versions the published Content references

export const CONTENT_API_PREFIX = "/api/content/v1";
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;

/**
 * `head()` returns the storage head; `project(providers)` is the host's projection (the same one its static build
 * and preview use) and `routes(renderData)` lists the pages it renders; `siteId` is fixed by the host.
 * Authorization is the caller's job.
 */
export function createContentReadApi({ siteId, head, project, routes, assets = () => [] }) {
  async function published() {
    const current = await head();
    const { baseline, integrationFence, definition } = current.state;
    const providers = current.baselineProviders;
    const renderData = project(providers);
    return { siteId, baseline, integrationFence, definition, providers, renderData, routes: routes(renderData) };
  }
  const tag = site => `"${site.baseline.contentDigest}.${site.baseline.gitSha.slice(0, 12)}.${site.integrationFence}"`;
  const entryRow = (providerId, entry) => ({ entry: { providerId, modelId: entry.modelId, recordId: entry.id }, lifecycle: entry.lifecycle, updatedAt: entry.updatedAt, values: entry.values });

  async function handle({ method, path, searchParams, ifNoneMatch }) {
    if (method !== "GET" && method !== "HEAD") return { status: 405, body: { code: "invalid-request", message: "Read only" } };
    const site = await published();
    const etag = tag(site);
    const identity = { siteId, baseline: site.baseline, integrationFence: site.integrationFence };
    const ok = body => ifNoneMatch === etag ? { status: 304, body: null, etag } : { status: 200, body: { ...identity, ...body }, etag };
    const visible = site.providers.map(provider => ({ providerId: provider.providerId, models: provider.models,
      entries: provider.entries.filter(entry => entry.lifecycle === "published") }));
    const rest = path.slice(CONTENT_API_PREFIX.length);
    if (rest === "/site") return ok({ definition: site.definition, routes: site.routes, renderData: site.renderData });
    if (rest === "/models") return ok({ items: visible.flatMap(provider => provider.models.map(model => ({ providerId: provider.providerId, modelId: model.id, document: model.document }))) });
    if (rest === "/assets") return ok({ items: await assets(site) });
    if (rest === "/entries") {
      const providerId = searchParams.get("providerId"), modelId = searchParams.get("modelId");
      if (!SEGMENT.test(providerId ?? "") || !SEGMENT.test(modelId ?? "")) return { status: 400, body: { code: "invalid-request", message: "providerId and modelId are required" } };
      const provider = visible.find(item => item.providerId === providerId);
      return ok({ items: (provider?.entries ?? []).filter(entry => entry.modelId === modelId).map(entry => entryRow(providerId, entry)) });
    }
    const parts = rest.split("/").slice(1);
    if (parts[0] === "entries" && parts.length === 4 && parts.slice(1).every(part => SEGMENT.test(part))) {
      const [, providerId, modelId, recordId] = parts;
      const entry = visible.find(item => item.providerId === providerId)?.entries.find(item => item.modelId === modelId && item.id === recordId);
      if (!entry) return { status: 404, body: { code: "not-found", message: "No published Entry" } };
      return ok(entryRow(providerId, entry));
    }
    return { status: 404, body: { code: "not-found", message: "Not found" } };
  }
  return { handle, published };
}
