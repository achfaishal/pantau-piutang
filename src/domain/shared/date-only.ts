import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "./domain-result.js";

declare const dateOnlyBrand: unique symbol;

export type DateOnly = string & { readonly [dateOnlyBrand]: true };

export const WEEKDAYS = {
  MONDAY: "MONDAY",
  TUESDAY: "TUESDAY",
  WEDNESDAY: "WEDNESDAY",
  THURSDAY: "THURSDAY",
  FRIDAY: "FRIDAY",
  SATURDAY: "SATURDAY",
  SUNDAY: "SUNDAY",
} as const;

export type Weekday = (typeof WEEKDAYS)[keyof typeof WEEKDAYS];

const WEEKDAY_BY_INDEX: readonly Weekday[] = [
  WEEKDAYS.MONDAY,
  WEEKDAYS.TUESDAY,
  WEEKDAYS.WEDNESDAY,
  WEEKDAYS.THURSDAY,
  WEEKDAYS.FRIDAY,
  WEEKDAYS.SATURDAY,
  WEEKDAYS.SUNDAY,
];

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_YEAR = 1;
const MAX_YEAR = 9999;

type DateParts = Readonly<{
  year: number;
  month: number;
  day: number;
}>;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

function daysBeforeYear(year: number): number {
  const completedYears = year - 1;
  return (
    completedYears * 365 +
    Math.floor(completedYears / 4) -
    Math.floor(completedYears / 100) +
    Math.floor(completedYears / 400)
  );
}

function daysBeforeMonth(year: number, month: number): number {
  const offsets = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const offset = offsets[month - 1];
  if (offset === undefined) throw new RangeError("Month is outside 1-12");
  return offset + (month > 2 && isLeapYear(year) ? 1 : 0);
}

function toDayNumber(parts: DateParts): number {
  return daysBeforeYear(parts.year) + daysBeforeMonth(parts.year, parts.month) + parts.day - 1;
}

function parseParts(value: DateOnly): DateParts {
  return {
    year: Number(value.slice(0, 4)),
    month: Number(value.slice(5, 7)),
    day: Number(value.slice(8, 10)),
  };
}

function fromDayNumber(dayNumber: number): DateOnly {
  let low = MIN_YEAR;
  let high = MAX_YEAR;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (daysBeforeYear(middle + 1) <= dayNumber) {
      low = middle + 1;
    } else if (daysBeforeYear(middle) > dayNumber) {
      high = middle - 1;
    } else {
      const year = middle;
      let remaining = dayNumber - daysBeforeYear(year);
      let month = 1;

      while (remaining >= daysInMonth(year, month)) {
        remaining -= daysInMonth(year, month);
        month += 1;
      }

      const day = remaining + 1;
      return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` as DateOnly;
    }
  }

  throw new RangeError("Day number is outside the supported date-only range");
}

export function parseDateOnly(input: unknown): DomainResult<DateOnly> {
  if (typeof input !== "string") {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_DATE_ONLY",
      "Date-only input must be a canonical YYYY-MM-DD string.",
    );
  }

  const match = DATE_ONLY_PATTERN.exec(input);
  if (match === null) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_DATE_ONLY",
      "Date-only input must be a canonical YYYY-MM-DD string.",
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    year < MIN_YEAR ||
    year > MAX_YEAR ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  ) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_DATE_ONLY",
      "Date-only input is not a valid Gregorian calendar date.",
    );
  }

  return domainSuccess(input as DateOnly);
}

export function compareDateOnly(left: DateOnly, right: DateOnly): -1 | 0 | 1 {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function dateOnlyEquals(left: DateOnly, right: DateOnly): boolean {
  return left === right;
}

export function differenceInCalendarDays(later: DateOnly, earlier: DateOnly): number {
  return toDayNumber(parseParts(later)) - toDayNumber(parseParts(earlier));
}

export function addCalendarDays(
  date: DateOnly,
  numberOfDays: number,
): DomainResult<DateOnly> {
  if (!Number.isSafeInteger(numberOfDays)) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_CALENDAR_DAY_OFFSET",
      "Calendar-day offset must be a safe integer.",
    );
  }

  const target = toDayNumber(parseParts(date)) + numberOfDays;
  const maximum = daysBeforeYear(MAX_YEAR + 1) - 1;
  if (target < 0 || target > maximum) {
    return domainFailure(
      "INVALID_INPUT",
      "DATE_ONLY_OUT_OF_RANGE",
      "Calendar-day operation produced a date outside 0001-01-01 through 9999-12-31.",
    );
  }

  return domainSuccess(fromDayNumber(target));
}

export function getDayOfWeek(date: DateOnly): Weekday {
  const weekday = WEEKDAY_BY_INDEX[toDayNumber(parseParts(date)) % 7];
  if (weekday === undefined) throw new RangeError("Unable to resolve weekday");
  return weekday;
}
