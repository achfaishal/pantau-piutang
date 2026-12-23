import { parseDateOnly, type DateOnly } from "../domain/shared/date-only.js";

export type RuntimeBusinessTime = Readonly<{ businessDate: DateOnly; occurredAt: string }>;

export interface RuntimeBusinessClock {
  read(): RuntimeBusinessTime;
}

export function createRuntimeBusinessClock(
  timeZone: string,
  now: () => Date = () => new Date(),
): RuntimeBusinessClock {
  if (typeof timeZone !== "string" || timeZone.trim() !== timeZone || timeZone.length === 0) {
    throw new TypeError("A configured IANA business timezone is required.");
  }
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatter.format(new Date(0));
  } catch {
    throw new TypeError("The configured business timezone is invalid.");
  }
  return Object.freeze({
    read(): RuntimeBusinessTime {
      const instant = now();
      if (!(instant instanceof Date) || !Number.isFinite(instant.getTime())) {
        throw new TypeError("The runtime clock returned an invalid instant.");
      }
      const parts = Object.fromEntries(
        formatter.formatToParts(instant)
          .filter((part) => part.type === "year" || part.type === "month" || part.type === "day")
          .map((part) => [part.type, part.value]),
      );
      const parsed = parseDateOnly(`${parts.year}-${parts.month}-${parts.day}`);
      if (!parsed.ok) throw new TypeError("The configured business clock could not produce DateOnly.");
      return Object.freeze({ businessDate: parsed.value, occurredAt: instant.toISOString() });
    },
  });
}
