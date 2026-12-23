import { parseDateOnly } from "../domain/shared/date-only.js";
import { buildActiveAgingState, emptyAgingSummary } from "./aging-engine.js";
import {
  ACTIVE_AGING_ERROR_CODES,
  type ActiveAgingErrorCode,
  type ActiveSnapshotReadRepository,
  type GetActiveAgingStateFailure,
  type GetActiveAgingStateResult,
} from "./types.js";

export type GetActiveAgingStateInput = Readonly<{
  currentBusinessDate: unknown;
}>;

function failure(code: ActiveAgingErrorCode, message: string): GetActiveAgingStateFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}

export function createGetActiveAgingState(
  repository: ActiveSnapshotReadRepository,
) {
  return async function getActiveAgingState(
    input: GetActiveAgingStateInput,
  ): Promise<GetActiveAgingStateResult> {
    const currentBusinessDate = parseDateOnly(input.currentBusinessDate);
    if (!currentBusinessDate.ok) {
      return failure(
        ACTIVE_AGING_ERROR_CODES.INVALID_CURRENT_BUSINESS_DATE,
        "Current business date must be a canonical YYYY-MM-DD value.",
      );
    }

    try {
      const loaded = await repository.loadActiveAcceptedSnapshot();
      if (loaded.state === "ERROR") return failure(loaded.error.code, loaded.error.message);
      if (loaded.state === "NO_ACTIVE_SNAPSHOT") {
        return Object.freeze({ ok: true, value: Object.freeze({
          status: "NO_ACTIVE_SNAPSHOT",
          snapshot: null,
          freshness: null,
          outstanding: Object.freeze([]),
          overdueDefault: Object.freeze([]),
          summary: emptyAgingSummary(),
        }) });
      }

      const state = buildActiveAgingState(loaded.value, currentBusinessDate.value);
      if (!state.ok) {
        const code = Object.values(ACTIVE_AGING_ERROR_CODES).includes(
          state.error.code as ActiveAgingErrorCode,
        )
          ? state.error.code as ActiveAgingErrorCode
          : ACTIVE_AGING_ERROR_CODES.ACTIVE_SNAPSHOT_INTEGRITY_ERROR;
        return failure(code, state.error.message);
      }
      return Object.freeze({ ok: true, value: state.value });
    } catch {
      return failure(
        ACTIVE_AGING_ERROR_CODES.READ_PERSISTENCE_FAILED,
        "Active financial state could not be read safely.",
      );
    }
  };
}

