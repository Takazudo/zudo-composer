import { DatabaseSync } from "node:sqlite";
import type { TeamsD1Database, TeamsD1Statement } from "../types";

/** A D1 stand-in over node:sqlite: positional and numbered parameters, atomic batches, foreign keys and triggers. */
export function sqliteD1(): TeamsD1Database & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys=ON");
  const statement = (sql: string, values: unknown[] = []): TeamsD1Statement & { exec(): { results: unknown[]; meta: { changes: number } } } => ({
    bind: (...next: unknown[]) => statement(sql, next),
    exec() {
      const prepared = raw.prepare(sql);
      const params = values.map(value => value === undefined ? null : typeof value === "boolean" ? Number(value) : value) as never[];
      if (prepared.columns().length) return { results: prepared.all(...params) as unknown[], meta: { changes: 0 } };
      return { results: [], meta: { changes: Number(prepared.run(...params).changes) } };
    },
    async first<T>() { return (this.exec().results[0] ?? null) as T | null; },
    async all<T>() { return { results: this.exec().results as T[] }; },
    async run() { return { meta: this.exec().meta }; },
  });
  return {
    raw,
    prepare: sql => statement(sql),
    async batch(statements) {
      raw.exec("BEGIN");
      try {
        const results = statements.map(item => (item as ReturnType<typeof statement>).exec());
        raw.exec("COMMIT");
        return results;
      } catch (error) { raw.exec("ROLLBACK"); throw error; }
    },
  };
}

