import type { D1DatabaseLike } from "../hosted-content/d1";
import { requireMcp, type AuthoringScope, type AuthoringTarget } from "./mcp-access";

export type ReviewState = "pending" | "approved" | "rejected" | "ready" | "applying" | "succeeded" | "failed" | "unknown" | "reconciliation-needed";
export interface ReviewPlan {
  id: string;
  target: AuthoringTarget;
  binding: string;
  actor: string;
  grantId: string;
  clientId: string;
  policy: string;
  scopes: readonly AuthoringScope[];
  kind: "content" | "publish";
  source: string;
  destination: string;
  digest: string;
  expires: number;
  counts: Record<string, number>;
  diff: unknown[];
  candidate: unknown;
  state: ReviewState;
  reviewer?: string;
  key?: string;
  outcome?: string;
}
export interface LedgerRow { version: string; value: unknown }
export interface AuthoringLedger {
  read(id: string): Promise<LedgerRow | null>;
  /** Create only when version is null. A claim reserves the key and changes state in the same compare-and-swap. */
  write(id: string, version: string | null, value: unknown, expires: number, claim?: string): Promise<boolean>;
}

/** Operator provisioned on a separate private database. Never executed by opening a ledger. */
export const AUTHORING_LEDGER_SCHEMA = "CREATE TABLE composer_mcp_v1 (id TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), expires INTEGER NOT NULL, claim TEXT UNIQUE)";
export function createD1AuthoringLedger(db: D1DatabaseLike): AuthoringLedger {
  return {
    async read(id) {
      const row = await db.prepare("SELECT version, value FROM composer_mcp_v1 WHERE id=?").bind(id).first<{ version: string; value: string }>();
      return row ? { version: row.version, value: JSON.parse(row.value) } : null;
    },
    async write(id, version, value, expires, claim) {
      const json = JSON.stringify(value);
      requireMcp(new TextEncoder().encode(json).length <= 1900000, "too_large");
      const next = crypto.randomUUID();
      const statement = version === null
        ? db.prepare("INSERT INTO composer_mcp_v1(id,version,value,expires) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(id, next, json, expires)
        : db.prepare(`UPDATE composer_mcp_v1 SET version=?1,value=?2,claim=coalesce(?3,claim)
            WHERE id=?4 AND version=?5 AND expires=?6 AND (?3 IS NULL OR (claim IS NULL AND expires>?7
            AND NOT EXISTS(SELECT 1 FROM composer_mcp_v1 WHERE claim=?3)))`).bind(next, json, claim ?? null, id, version, expires, Date.now());
      return (await db.batch([statement]))[0]?.meta?.changes === 1;
    },
  };
}
