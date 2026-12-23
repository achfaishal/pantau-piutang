import { nextOperationalDay } from "./operational-day.js";
import { parseDateOnly, type DateOnly } from "../shared/date-only.js";
import { FOLLOW_UP_OUTCOMES, type FollowUpOutcome } from "./outcomes.js";

export type FollowUpScheduleInput = Readonly<{
  outcome: FollowUpOutcome;
  businessDate: DateOnly;
  note?: unknown;
  promiseDate?: unknown;
  nextCheckDate?: unknown;
  nextFollowUpDate?: unknown;
  continuedActionRequired?: unknown;
}>;

export type DerivedFollowUpSchedule = Readonly<{
  outcome: FollowUpOutcome;
  note: string | null;
  promiseDate: DateOnly | null;
  nextFollowUpDate: DateOnly | null;
}>;

export type FollowUpScheduleResult =
  | Readonly<{ ok: true; value: DerivedFollowUpSchedule }>
  | Readonly<{ ok: false; error: Readonly<{ code: "INVALID_FOLLOW_UP_RESULT"; message: string }> }>;
type ScheduleFailure = Extract<FollowUpScheduleResult, { ok: false }>;

function failure(message: string): ScheduleFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code: "INVALID_FOLLOW_UP_RESULT", message }) });
}

function optionalDate(value: unknown, label: string): DateOnly | null | ScheduleFailure {
  if (value === undefined || value === null || value === "") return null;
  const parsed = parseDateOnly(value);
  return parsed.ok ? parsed.value : failure(`${label} must be a canonical YYYY-MM-DD date.`);
}

function normalizedNote(value: unknown): string | null | ScheduleFailure {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > 4_000) return failure("Follow-up note is invalid.");
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function isFailure(value: unknown): value is ScheduleFailure {
  return typeof value === "object" && value !== null && "ok" in value;
}

export function deriveFollowUpSchedule(input: FollowUpScheduleInput): FollowUpScheduleResult {
  if (!Object.values(FOLLOW_UP_OUTCOMES).includes(input.outcome)) return failure("Follow-up outcome is unsupported.");
  const note = normalizedNote(input.note);
  if (isFailure(note)) return note;
  const promise = optionalDate(input.promiseDate, "Promise Date");
  if (isFailure(promise)) return promise;
  const nextCheck = optionalDate(input.nextCheckDate, "Next Check Date");
  if (isFailure(nextCheck)) return nextCheck;
  const explicitNext = optionalDate(input.nextFollowUpDate, "Next Follow-Up");
  if (isFailure(explicitNext)) return explicitNext;

  let next: DateOnly | null = null;
  if (input.outcome === FOLLOW_UP_OUTCOMES.NO_RESPONSE || input.outcome === FOLLOW_UP_OUTCOMES.NO_CLEAR_RESPONSE) {
    if (promise !== null || nextCheck !== null || explicitNext !== null) return failure("No-response scheduling is derived by the application.");
    const derived = nextOperationalDay(input.businessDate);
    if (!derived.ok) return failure("Next operational day could not be derived.");
    next = derived.value;
  } else if (input.outcome === FOLLOW_UP_OUTCOMES.PROMISE_TO_PAY) {
    if (promise === null) return failure("Promise to Pay requires Promise Date.");
    if (nextCheck !== null || explicitNext !== null) return failure("Promise to Pay scheduling is derived from Promise Date.");
    next = promise;
  } else if (input.outcome === FOLLOW_UP_OUTCOMES.CLAIMED_PAID) {
    if (promise !== null || explicitNext !== null || input.continuedActionRequired !== undefined) return failure("Claimed Paid accepts only an optional Next Check Date.");
    next = nextCheck;
  } else {
    if (note === null) return failure("Dispute/Other requires a non-blank note.");
    if (promise !== null || nextCheck !== null || typeof input.continuedActionRequired !== "boolean") return failure("Dispute/Other requires an explicit continued-action decision.");
    if (input.continuedActionRequired && explicitNext === null) return failure("Pending Dispute/Other requires Next Follow-Up.");
    if (!input.continuedActionRequired && explicitNext !== null) return failure("Next Follow-Up requires continued action to be selected.");
    next = explicitNext;
  }

  return Object.freeze({ ok: true, value: Object.freeze({ outcome: input.outcome, note, promiseDate: promise, nextFollowUpDate: next }) });
}
