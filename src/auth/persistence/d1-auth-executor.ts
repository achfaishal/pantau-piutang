import type { AuthSqlExecutor, SqlValue } from "./sql-auth-repository.js";

type D1RunResult = Readonly<{
  meta?: Readonly<{ changes?: number }>;
}>;

type D1BoundStatement = Readonly<{
  first<T>(): Promise<T | null>;
  run(): Promise<D1RunResult>;
}>;

type D1PreparedStatement = Readonly<{
  bind(...values: SqlValue[]): D1BoundStatement;
}>;

export type D1DatabasePort = Readonly<{
  prepare(sql: string): D1PreparedStatement;
}>;

export function createD1AuthSqlExecutor(database: D1DatabasePort): AuthSqlExecutor {
  return Object.freeze({
    first<T>(sql: string, parameters: readonly SqlValue[]): Promise<T | null> {
      return database.prepare(sql).bind(...parameters).first<T>();
    },
    async run(sql: string, parameters: readonly SqlValue[]): Promise<Readonly<{ changes: number }>> {
      const result = await database.prepare(sql).bind(...parameters).run();
      return Object.freeze({ changes: result.meta?.changes ?? 0 });
    },
  });
}
