export const FOLLOW_UP_OUTCOMES = Object.freeze([
  "NO_RESPONSE", "NO_CLEAR_RESPONSE", "PROMISE_TO_PAY", "CLAIMED_PAID", "DISPUTE_ISSUE", "OTHER",
]);

export function buildResultInput(input) {
  const outcome = input.outcome;
  if (!FOLLOW_UP_OUTCOMES.includes(outcome)) throw new TypeError("Hasil follow-up tidak valid.");
  const result = { outcome };
  const note = String(input.note ?? "").trim();
  if (note) result.note = note;
  if (outcome === "PROMISE_TO_PAY" && input.promiseDate) result.promiseDate = input.promiseDate;
  if (outcome === "CLAIMED_PAID" && input.nextCheckDate) result.nextCheckDate = input.nextCheckDate;
  if (outcome === "DISPUTE_ISSUE" || outcome === "OTHER") {
    result.continuedActionRequired = input.continuedActionRequired === true;
    if (result.continuedActionRequired && input.nextFollowUpDate) result.nextFollowUpDate = input.nextFollowUpDate;
  }
  return result;
}

export function buildRecordPayload({ selectedInvoiceIds, defaultResult, overrides = [], proceed = false }) {
  return {
    selectedInvoiceIds: [...selectedInvoiceIds],
    defaultResult: buildResultInput(defaultResult),
    perInvoiceOverrides: overrides.map((entry) => ({ invoiceId: entry.invoiceId, ...buildResultInput(entry) })),
    ...(proceed ? { proceedAfterRecentWarning: true } : {}),
  };
}
