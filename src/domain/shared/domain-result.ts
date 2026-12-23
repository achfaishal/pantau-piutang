export const DOMAIN_ERROR_CATEGORIES = {
  INVALID_INPUT: "INVALID_INPUT",
  BUSINESS_RULE_VIOLATION: "BUSINESS_RULE_VIOLATION",
  CONFLICT: "CONFLICT",
} as const;

export type DomainErrorCategory =
  (typeof DOMAIN_ERROR_CATEGORIES)[keyof typeof DOMAIN_ERROR_CATEGORIES];

export type DomainError = Readonly<{
  category: DomainErrorCategory;
  code: string;
  message: string;
  details?: Readonly<Record<string, unknown>>;
}>;

export type DomainSuccess<T> = Readonly<{
  ok: true;
  value: T;
}>;

export type DomainFailure = Readonly<{
  ok: false;
  error: DomainError;
}>;

export type DomainResult<T> = DomainSuccess<T> | DomainFailure;

export function domainSuccess<T>(value: T): DomainSuccess<T> {
  return Object.freeze({ ok: true, value });
}

export function domainFailure(
  category: DomainErrorCategory,
  code: string,
  message: string,
  details?: Readonly<Record<string, unknown>>,
): DomainFailure {
  const error: DomainError = Object.freeze({
    category,
    code,
    message,
    ...(details === undefined
      ? {}
      : { details: Object.freeze({ ...details }) }),
  });

  return Object.freeze({ ok: false, error });
}
