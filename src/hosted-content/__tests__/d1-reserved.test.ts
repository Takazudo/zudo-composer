import { describe, expect, it } from "vitest";
import { type D1DatabaseLike, classifyD1Database, dumpD1Database, initializeD1Database, snapshotD1Database } from "../d1";
import { createHostedContentConformanceSeed } from "../testing";
import { DatabaseSync } from "node:sqlite";

// Remote D1 has this table from creation (developers.cloudflare.com/d1/reference/sql-statements); local workerd refuses to
// create a `_cf_` table, so this runs on plain SQLite.
const REMOTE_KV = "CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB) WITHOUT ROWID";
type Bound = { sql: string; values: unknown[] };
const run = (raw: DatabaseSync, { sql, values }: Bound) => {
  const prepared = raw.prepare(sql);
  const params = values.map(value => value === undefined ? null : value) as never[];
  return prepared.columns().length ? { results: prepared.all(...params) } : { results: [], meta: { changes: Number(prepared.run(...params).changes) } };
};
/** A D1 stand-in over node:sqlite: bound statements and one transaction per batch. */
const withRemoteKv = () => {
  const raw = new DatabaseSync(":memory:");
  raw.exec(REMOTE_KV);
  const statement = (sql: string, values: unknown[] = []) => ({
    sql, values,
    bind: (...next: unknown[]) => statement(sql, next),
    first: async () => run(raw, { sql, values }).results[0] ?? null,
    all: async () => run(raw, { sql, values }),
    run: async () => run(raw, { sql, values }),
  });
  const db = {
    prepare: (sql: string) => statement(sql),
    async batch(statements: Bound[]) {
      raw.exec("BEGIN");
      try { const results = statements.map(item => run(raw, item)); raw.exec("COMMIT"); return results; }
      catch (error) { raw.exec("ROLLBACK"); throw error; }
    },
  };
  return { raw, db: db as unknown as D1DatabaseLike };
};

describe("D1's reserved _cf_ tables", () => {
  it("classifies a new remote database holding only _cf_KV as empty", async () => {
    expect(await classifyD1Database(withRemoteKv().db)).toEqual({ kind: "empty", problems: [] });
  });

  it("initializes beside _cf_KV and reopens as a current store holding exactly the seed", async () => {
    const { db } = withRemoteKv();
    expect(await initializeD1Database(db, createHostedContentConformanceSeed())).toEqual({ seeded: true, classification: "empty" });
    expect((await classifyD1Database(db)).kind).toBe("current");
    expect((await dumpD1Database(db)).state).toEqual(createHostedContentConformanceSeed().state);
    expect(Object.keys((await snapshotD1Database(db)).tables)).not.toContain("_cf_KV");
  });

  it("still refuses an unrelated table next to _cf_KV", async () => {
    const { db, raw } = withRemoteKv();
    raw.exec("CREATE TABLE notes (id TEXT PRIMARY KEY)");
    expect(await classifyD1Database(db)).toEqual({ kind: "foreign", problems: expect.arrayContaining(["unknown table notes"]) });
    await expect(initializeD1Database(db, createHostedContentConformanceSeed())).rejects.toMatchObject({ outcome: "incompatible" });
  });

  it("aborts creation when an unrelated table appears after classification, but not for a reserved one", async () => {
    const { db, raw } = withRemoteKv();
    let injected = false;
    const racing: D1DatabaseLike = { batch: statements => db.batch(statements), prepare: sql => {
      if (!injected && sql.startsWith("INSERT INTO hosted_commit_guard")) { injected = true; raw.exec("CREATE TABLE late (id TEXT)"); }
      return db.prepare(sql);
    } };
    await expect(initializeD1Database(racing, createHostedContentConformanceSeed())).rejects.toBeTruthy();
    expect((await snapshotD1Database(db)).schema.map(object => object.name).sort()).toEqual(["_cf_KV", "late"]);
  });
});
