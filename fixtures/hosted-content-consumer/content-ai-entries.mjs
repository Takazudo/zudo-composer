// Runtime smoke for the advertised Content-AI imports of an installed host: the entries load and export what
// the guide names, and /testing resolves to the shipped build.
import assert from "node:assert/strict";
import * as portable from "zudo-composer/hosted-content";
import * as node from "zudo-composer/hosted-content/node";
import * as mcp from "zudo-composer/hosted-content/mcp";

for (const name of ["createHostedContentEditorial", "createContentAiService", "createMemoryContentAiProposalStore", "createFakeContentAiProposer", "contentAiCandidateDigest", "runContentAiOperation", "EditorialError"])
  assert.equal(typeof portable[name], "function", `zudo-composer/hosted-content exports ${name}`);
assert.deepEqual([...portable.CONTENT_AI_FIELD_KEYS], ["title", "body"]);
for (const name of ["createMcpDispatcher", "createStreamableHttpMcpHandler", "createHostedMcpSession", "narrowFieldPolicy", "mcpToolFailure"])
  assert.equal(typeof mcp[name], "function", `zudo-composer/hosted-content/mcp exports ${name}`);
assert.deepEqual(mcp.HOSTED_MCP_TOOLS.map(tool => tool.name).filter(name => /apply|approve|publish/.test(name)), [], "no MCP tool applies, approves or publishes");
assert.equal(typeof node.createContentAiProvider, "function", "zudo-composer/hosted-content/node exports createContentAiProvider");
// Configuration validation is local only: this does not probe a CLI or make a model request.
const configured = await node.createContentAiProvider({ provider: "codex-cli", executable: "/nonexistent/never-run-in-entry-smoke", model: "gpt-6-astra", effort: "medium", serviceTier: "default" });
assert.equal(configured.kind, "codex-cli");
await assert.rejects(node.createContentAiProvider({ provider: "claude-cli", serviceTier: "default" }), /serviceTier is not supported/);
const fake = await node.createContentAiProvider({ provider: "fake" });
assert.equal((await fake.inference()).state, "ready");
assert.match(import.meta.resolve("zudo-composer/hosted-content/testing"), /node_modules\/zudo-composer\/server\/hosted-content\//, "/testing resolves to the shipped build");
console.log("Content-AI entries: hosted-content, /testing, /mcp and /node resolve.");
