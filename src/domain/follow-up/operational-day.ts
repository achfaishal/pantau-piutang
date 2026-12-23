import {
  WEEKDAYS,
  addCalendarDays,
  getDayOfWeek,
  type DateOnly,
} from "../shared/date-only.js";
import type { DomainResult } from "../shared/domain-result.js";

export function nextOperationalDay(date: DateOnly): DomainResult<DateOnly> {
  const nextDate = addCalendarDays(date, 1);
  if (!nextDate.ok) return nextDate;

  if (getDayOfWeek(nextDate.value) !== WEEKDAYS.SUNDAY) return nextDate;
  return addCalendarDays(nextDate.value, 1);
}
