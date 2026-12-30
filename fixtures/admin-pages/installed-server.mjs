// Run outside the checkout after a strict install. The page endpoint must never open persistence.
import assert from "node:assert/strict";
import { createHostedAuthoringServer } from "zudo-composer/hosted-authoring/server";
import { adminPages } from "./pages.mjs";
import { exampleService } from "./service.mjs";

const identity = { actorId: "editor", projectId: "stationery", grants: ["stock.read"], locale: "en" };
let current = identity;
const forbidden = () => { throw new Error("The page handler reached workspace storage."); };
const workspace = {
  basePath: "/authoring", db: { prepare: forbidden, batch: forbidden }, seed: forbidden,
  authorize: async () => ({ actorId: "editor" }),
};
const server = createHostedAuthoringServer({
  ...workspace, adminPages: { pages: adminPages, service: exampleService(() => current) },
});
const post = (operation, target = server) => target.handle(new globalThis.Request("https://example.test/authoring/admin-pages", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ pageId: "inventory", operation, actorId: identity.actorId, projectId: identity.projectId }),
}));
const opened = await post(null);
assert.equal(opened.status, 200);
assert.deepEqual(await opened.json(), identity);
assert.equal((await post("list")).status, 200);
assert.equal((await post("update")).status, 403);
current = null;
assert.equal((await post("list")).status, 403);
assert.equal((await post(null, createHostedAuthoringServer(workspace))).status, 404);
