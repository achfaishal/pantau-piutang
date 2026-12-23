export type D1SqlValue = string | number | null;

export type D1BatchResult<T = unknown> = Readonly<{
  success?: boolean;
  error?: string;
  results?: readonly T[];
  meta?: Readonly<{ changes?: number }>;
}>;

export interface D1PreparedStatement {
  bind(...values: D1SqlValue[]): D1PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<D1BatchResult<T>>;
  run(): Promise<D1BatchResult>;
}

export interface D1BatchDatabase {
  prepare(sql: string): D1PreparedStatement;
  batch<T = unknown>(statements: readonly D1PreparedStatement[]): Promise<readonly D1BatchResult<T>[]>;
  withSession?(constraint?: "first-primary"): D1BatchDatabase;
}

export type D1SqlExecutor = Readonly<{
  readonly writesAreDeferred: true;
  first<T>(sql: string, parameters: readonly D1SqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, parameters: readonly D1SqlValue[]): Promise<readonly T[]>;
  run(sql: string, parameters: readonly D1SqlValue[]): Promise<Readonly<{ changes: number }>>;
  transaction<T>(work: (executor: D1SqlExecutor) => Promise<T>): Promise<T>;
}>;

/** Repository-controlled guardrail, not a documented Cloudflare D1 limit. */
export const DEFAULT_D1_ATOMIC_BATCH_INTERNAL_SAFETY_CAP = 900;

export type D1GuardConflict =
  | "PREPARATION_BASELINE"
  | "ACTIVATION_BASELINE"
  | "FOLLOW_UP_CURRENT_STATE"
  | "FOLLOW_UP_CORRECTION_BRANCH"
  | "CONTACT_CURRENT_VERSION";

export class D1GuardConflictError extends Error {
  constructor(readonly guard: D1GuardConflict) {
    super("A D1 transaction guard rejected stale or conflicting state.");
  }
}

function guardedConflict(error: unknown): D1GuardConflict | null {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("prepared snapshot baseline guard failed")) return "PREPARATION_BASELINE";
  if (message.includes("snapshot acceptance guard failed")) return "ACTIVATION_BASELINE";
  if (message.includes("UNIQUE constraint failed: active_snapshot_state.state_key")) return "ACTIVATION_BASELINE";
  if (message.includes("follow-up active financial context guard failed")) return "FOLLOW_UP_CURRENT_STATE";
  if (message.includes("follow-up correction branch already exists")) return "FOLLOW_UP_CORRECTION_BRANCH";
  if (message.includes("UNIQUE constraint failed: collection_contact_versions.customer_id")) return "CONTACT_CURRENT_VERSION";
  if (message.includes("contact audit final-state guard failed")) return "CONTACT_CURRENT_VERSION";
  return null;
}

export function normalizeD1BatchError(error: unknown): Error {
  const conflict = guardedConflict(error);
  return conflict === null ? new Error("D1 atomic batch failed.") : new D1GuardConflictError(conflict);
}

/**
 * D1 has no callback transaction API. Reads are preflight operations and every
 * write produced by the callback is recorded, then committed by one D1 batch.
 * Commit-time concurrency checks live in database constraints and triggers.
 */
export function createD1BatchExecutor(
  database: D1BatchDatabase,
  options: Readonly<{ maxStatements?: number }> = {},
): D1SqlExecutor {
  const maxStatements = options.maxStatements ?? DEFAULT_D1_ATOMIC_BATCH_INTERNAL_SAFETY_CAP;
  if (!Number.isSafeInteger(maxStatements) || maxStatements <= 0) {
    throw new Error("D1 batch statement limit must be a positive safe integer.");
  }

  const direct = Object.freeze({
    writesAreDeferred: true as const,
    async first<T>(sql: string, parameters: readonly D1SqlValue[]): Promise<T | undefined> {
      return (await database.prepare(sql).bind(...parameters).first<T>()) ?? undefined;
    },
    async all<T>(sql: string, parameters: readonly D1SqlValue[]): Promise<readonly T[]> {
      return (await database.prepare(sql).bind(...parameters).all<T>()).results ?? [];
    },
    async run(sql: string, parameters: readonly D1SqlValue[]): Promise<Readonly<{ changes: number }>> {
      const result = await database.prepare(sql).bind(...parameters).run();
      if (result.success === false) throw new Error("D1 statement execution failed.");
      return Object.freeze({ changes: result.meta?.changes ?? 0 });
    },
  });

  let transaction!: D1SqlExecutor["transaction"];
  transaction = async <T>(work: (value: D1SqlExecutor) => Promise<T>): Promise<T> => {
    const statements: D1PreparedStatement[] = [];
    const planner: D1SqlExecutor = Object.freeze({
      ...direct,
      async run(sql: string, parameters: readonly D1SqlValue[]) {
        if (statements.length >= maxStatements) {
          throw new Error("D1 atomic batch statement limit exceeded.");
        }
        statements.push(database.prepare(sql).bind(...parameters));
        // Planning evidence only; SQL guards determine whether commit is valid.
        return Object.freeze({ changes: 1 });
      },
      transaction,
    });

    const value = await work(planner);
    if (statements.length === 0) return value;
    let results: readonly D1BatchResult[];
    try {
      results = await database.batch(statements);
    } catch (error) {
      throw normalizeD1BatchError(error);
    }
    if (results.length !== statements.length || results.some((result) => result.success === false)) {
      throw new Error("D1 atomic batch did not commit every planned statement.");
    }
    return value;
  };

  return Object.freeze({ ...direct, transaction });
}
