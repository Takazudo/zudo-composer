import { z } from "zod";
import type { McpToolDescriptor } from "../hosted-content/mcp";
import { requireMcp, type Access, type AuthoringOptions, type AuthoringScope } from "./mcp-access";
import type { Capture } from "./mcp-workspace";

export const id = z.string().min(1).max(256);
export const source = z.string().regex(/^[a-f0-9]{64}$/);
export const paging = { offset: z.int().min(0).max(1000000).optional(), limit: z.int().min(1).max(50).optional() };
export function page<T>(rows: readonly T[], { offset = 0, limit = 25 }: { offset?: number; limit?: number }) {
  return { items: rows.slice(offset, offset + limit), nextOffset: offset + limit < rows.length ? offset + limit : null };
}
export interface ToolContext {
  options: AuthoringOptions;
  auth: Access;
  read(expected?: string): Promise<Capture>;
  recheck(): Promise<void>;
}
type Tool = {
  descriptor: McpToolDescriptor;
  available(options: AuthoringOptions, auth: Access): boolean;
  run(args: unknown, context: ToolContext): Promise<unknown>;
};
export function tool<T extends z.ZodType>(name: string, description: string, schema: T,
  execute: (args: z.infer<T>, context: ToolContext) => Promise<unknown>,
  config: { anyScope?: AuthoringScope[]; scopes?: AuthoringScope[]; enabled?(options: AuthoringOptions, auth: Access): boolean; writes?: boolean; destructive?: boolean; idempotent?: boolean } = {}): Tool {
  const scopes: AuthoringScope[] = ["mcp:read", ...config.scopes ?? []];
  const descriptor = { name: "composer_" + name, description, inputSchema: z.toJSONSchema(schema),
    annotations: { readOnlyHint: !config.writes, destructiveHint: !!config.destructive, idempotentHint: config.idempotent ?? !config.writes, openWorldHint: false },
    securitySchemes: (config.anyScope?.map(scope => [...scopes, scope]) ?? [scopes]).map(permissions => ({ type: "oauth2" as const, scopes: permissions })) };
  return { descriptor, available: (options, auth) => auth.has(...scopes) && (!config.anyScope || config.anyScope.some(scope => auth.has(scope))) && (config.enabled?.(options, auth) ?? true),
    async run(args, context) {
      const parsed = schema.safeParse(args);
      requireMcp(parsed.success, "validation");
      return execute(parsed.data, context);
    } };
}
