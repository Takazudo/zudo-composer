import { z } from "zod";
import { sniffAsset } from "../assets/model/sniff";
import { requireMcp, type AuthoringAsset } from "./mcp-access";
import { page, paging, source, tool, type ToolContext } from "./mcp-tool";

const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,255}$/);
const ref = z.strictObject({ providerId: name, assetId: name, versionId: name });
const mime = z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const detail = ref.extend({ size: z.int().nonnegative(), mime, folderId: name });
export interface AuthoringAssets {
  list(source: string): Promise<readonly z.infer<typeof detail>[]>;
  /** Return the decoded format only for a single complete image within the supplied pixel budget. */
  decode?(bytes: Uint8Array, maxPixels: number): Promise<string>;
  maxBytes: number;
  /** Create-only private vault. Enforce expiration at access and remove abandoned bytes. */
  stage?(input: { id: string; binding: string; folderId: string; bytes: Uint8Array; mime: string; expires: number }): Promise<void>;
}
export interface OperationAudit {
  list(projectId: string, workspaceId: string): Promise<readonly {
    operationId: string; kind: "content" | "publish"; affected: number; digest: string; recorded: number;
    state: "applying" | "succeeded" | "unknown" | "reconciliation-needed" | "failed";
  }[]>;
}
async function list(context: ToolContext, source: string) {
  await context.read(source);
  const rows = await context.options.assets!.list(source);
  return rows.map(item => detail.parse(item)).filter(row => context.auth.policy.asset?.(row));
}
function matches(a: AuthoringAsset, b: AuthoringAsset) {
  return a.assetId === b.assetId && a.providerId === b.providerId && a.versionId === b.versionId;
}
export const assetTools = [
  tool("assets_list", "Permitted exact managed versions. No replacement, trash or promotion.", z.strictObject({ source, ...paging }),
    async (input, context) => ({ source: input.source, ...page(await list(context, input.source), input) }),
    { enabled: (o, auth) => !!o.assets && !!auth.policy.asset, scopes: ["mcp:assets"] }),
  tool("asset_get", "Inspect a permitted managed version.", z.strictObject({ source, asset: ref }), async (input, context) => {
    const asset = (await list(context, input.source)).find(item => matches(item, input.asset));
    requireMcp(asset, "not_found");
    return { source: input.source, asset };
  }, { enabled: (o, auth) => !!o.assets && !!auth.policy.asset, scopes: ["mcp:assets"] }),
  tool("asset_stage", "Stage one bounded image privately for fifteen minutes. No automatic promotion.", z.strictObject({
    source, folderId: name, mime, base64: z.string().min(4).max(196608).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }), async (input, context) => {
    const assets = context.options.assets!;
    await context.read(input.source);
    requireMcp(context.auth.policy.folder?.(input.folderId));
    const raw = atob(input.base64);
    requireMcp(btoa(raw) === input.base64 && raw.length <= assets.maxBytes, "validation");
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    requireMcp(sniffAsset(bytes)?.mimeType === input.mime && await assets.decode!(bytes.slice(), 16000000) === input.mime, "validation");
    const expires = Date.now() + 900000, id = crypto.randomUUID();
    await context.recheck();
    await assets.stage!({ id, expires, bytes, binding: context.auth.binding, mime: input.mime, folderId: input.folderId });
    return { id, expires, state: "private" };
  }, { enabled: (o, auth) => !!o.assets?.stage && !!o.assets.decode && !!auth.policy.folder, scopes: ["mcp:edit", "mcp:assets"], writes: true }),
  tool("audit_list", "Recent project content operation summaries only.", z.strictObject(paging), async (input, { options }) => {
    const rows = await options.audit!.list(options.target.projectId, options.target.workspaceId);
    const summary = z.object({ operationId: z.uuid(), kind: z.enum(["content", "publish"]), recorded: z.int(), affected: z.int().nonnegative(), digest: source,
      state: z.enum(["applying", "succeeded", "unknown", "reconciliation-needed", "failed"]) });
    return page(rows.slice(0, 250).map(row => summary.parse(row)), input);
  }, { enabled: o => !!o.audit, scopes: ["mcp:audit"] }),
];
