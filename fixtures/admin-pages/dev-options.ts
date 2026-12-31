// Static consumer probe independent of config and hosted page registration.
import type { ComposerDevServerOptions, resolveComposerDevConfig, startComposerDevServer } from "zudo-composer";

const trusted = {
  async authorize(request: Request, pageId: string, operation: string | null) {
    if (request.method !== "POST" || pageId !== "inventory" || (operation !== null && operation !== "list")) return null;
    const identity = { projectId: "stationery", actorId: "editor", locale: "en", grants: ["stock.read"] };
    return operation === null ? identity : { ...identity, execute: async () => ["Pencils"] };
  },
};
const unregistered: ComposerDevServerOptions = {};
const resolveOptions: Parameters<typeof resolveComposerDevConfig>[0] = { adminPageService: trusted };
const startOptions: Parameters<typeof startComposerDevServer>[0] = { adminPageService: trusted };

const missing = {};
const incomplete = { authorize: async () => ({ actorId: "editor" }) };
const numeric = {
  authorize: async (request: Request, page: string, op: number) => {
    void [request, page, op];
    return null;
  },
};
// @ts-expect-error A page service must authorize requests.
const noAuthority: ComposerDevServerOptions = { adminPageService: missing };
// @ts-expect-error A successful authorization must include the complete identity.
const noProject: ComposerDevServerOptions = { adminPageService: incomplete };
// @ts-expect-error Operations are strings or null, never numbers.
const wrongOperation: ComposerDevServerOptions = { adminPageService: numeric };

void [unregistered, resolveOptions, startOptions, noAuthority, noProject, wrongOperation];
