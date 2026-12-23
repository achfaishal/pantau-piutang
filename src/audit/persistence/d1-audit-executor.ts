import type {
  AuditSqlExecutor,
  AuditSqlValue,
} from "./sql-audit-repository.js";

type D1RunResult = Readonly<{ meta?: Readonly<{ changes?: number }> }>;
type D1AllResult<T> = Readonly<{ results?: readonly T[] }>;
type D1BoundStatement = Readonly<{
  all<T>(): Promise<D1AllResult<T>>;
  run(): Promise<D1RunResult>;
}>;
type D1PreparedStatement = Readonly<{
  bind(...values: AuditSqlValue[]): D1BoundStatement;
}>;
export type D1AuditDatabasePort = Readonly<{
  prepare(sql: string): D1PreparedStatement;
}>;

export function createD1AuditSqlExecutor(database: D1AuditDatabasePort): AuditSqlExecutor {
  return Object.freeze({
    async all<T>(sql: string, parameters: readonly AuditSqlValue[]): Promise<readonly T[]> {
      const result = await database.prepare(sql).bind(...parameters).all<T>();
      return result.results ?? [];
    },
    async run(sql: string, parameters: readonly AuditSqlValue[]): Promise<Readonly<{ changes: number }>> {
      const result = await database.prepare(sql).bind(...parameters).run();
      return Object.freeze({ changes: result.meta?.changes ?? 0 });
    },
  });
}
