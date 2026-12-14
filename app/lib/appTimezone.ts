import {
  CalendarDate,
  CalendarDateTime,
  fromDate,
  startOfWeek as intlStartOfWeek,
  toCalendarDate,
  today,
} from "@internationalized/date";

import { getBrowserTimezone, isTimezoneRegistered } from "~/types/global";
import { isValidTimezone } from "~/types/ui";

const DEFAULT_APP_TIMEZONE = "America/Chicago";
const WEEK_LOCALE = "en-US";

let cachedAppTimezoneKey = "";
let cachedAppTimezone = DEFAULT_APP_TIMEZONE;

function readConfiguredTimezone() {
  try {
    const configured = useRuntimeConfig().public.tz;
    if (typeof configured === "string")
      return configured;
  }
  catch {
  }
  return undefined;
}

function resolveAppTimezone(registered: boolean, browserTimezone: string, configured: string | undefined) {
  if (registered && browserTimezone && isValidTimezone(browserTimezone))
    return browserTimezone;
  if (configured && isValidTimezone(configured))
    return configured;
  return DEFAULT_APP_TIMEZONE;
}

export function getAppTimezone() {
  const registered = isTimezoneRegistered();
  const browserTimezone = registered ? getBrowserTimezone() ?? "" : "";
  const configured = readConfiguredTimezone();
  const key = `${registered ? "1" : "0"}\0${browserTimezone}\0${configured ?? ""}`;
  if (key === cachedAppTimezoneKey)
    return cachedAppTimezone;
  cachedAppTimezone = resolveAppTimezone(registered, browserTimezone, configured);
  cachedAppTimezoneKey = key;
  return cachedAppTimezone;
}

export function toAppZoned(instant: Date) {
  try {
    return fromDate(instant, getAppTimezone());
  }
  catch {
    return fromDate(instant, "UTC");
  }
}

export function toAppCalendarDate(instant: Date) {
  return toCalendarDate(toAppZoned(instant));
}

export function appToday() {
  try {
    return today(getAppTimezone());
  }
  catch {
    return today("UTC");
  }
}

export function fromAppCalendarDate(
  date: CalendarDate,
  time?: { hour?: number; minute?: number; second?: number },
) {
  const zone = getAppTimezone();
  if (time) {
    return new CalendarDateTime(
      date.year,
      date.month,
      date.day,
      time.hour ?? 0,
      time.minute ?? 0,
      time.second ?? 0,
    ).toDate(zone);
  }
  return date.toDate(zone);
}

function asCalendarDate(value: Date | CalendarDate) {
  if (value instanceof Date)
    return toAppCalendarDate(value);
  return value;
}

export function isSameAppDay(
  a: Date | CalendarDate,
  b: Date | CalendarDate,
) {
  return asCalendarDate(a).compare(asCalendarDate(b)) === 0;
}

export function appDayUtcOrdinal(date: Date | CalendarDate) {
  const app = asCalendarDate(date);
  return Date.UTC(app.year, app.month - 1, app.day);
}

export function utcDayOrdinal(date: Date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function isSameAppMonth(
  a: Date | CalendarDate,
  b: Date | CalendarDate,
) {
  const left = asCalendarDate(a);
  const right = asCalendarDate(b);
  return left.year === right.year && left.month === right.month;
}

export function startOfAppWeek(date: CalendarDate) {
  return intlStartOfWeek(date, WEEK_LOCALE);
}

export function addAppDays(date: CalendarDate, n: number) {
  return date.add({ days: n });
}

export function startOfAppCalendarDay(date: Date | CalendarDate) {
  return fromAppCalendarDate(asCalendarDate(date));
}

export function endOfAppCalendarDay(date: Date | CalendarDate) {
  return new Date(fromAppCalendarDate(addAppDays(asCalendarDate(date), 1)).getTime() - 1);
}

export function parseAppDateInput(value: string | Date) {
  if (typeof value === "string") {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
    if (match) {
      return fromAppCalendarDate(new CalendarDate(
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
      ));
    }
    return startOfAppCalendarDay(new Date(value));
  }
  return startOfAppCalendarDay(value);
}

export function addAppWeeks(date: CalendarDate, n: number) {
  return date.add({ weeks: n });
}

export function addAppMonths(date: CalendarDate, n: number) {
  return date.add({ months: n });
}

export function formatAppInstant(
  instant: Date,
  options: Intl.DateTimeFormatOptions,
  locale?: string,
) {
  return new Intl.DateTimeFormat(locale, {
    ...options,
    timeZone: getAppTimezone(),
  }).format(instant);
}

export function formatAppTime(instant: Date, locale?: string) {
  return formatAppInstant(instant, {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }, locale);
}

export function getAppHourMinute(instant: Date) {
  const zoned = toAppZoned(instant);
  return { hour: zoned.hour, minute: zoned.minute };
}

export function getAppISOWeek(instant: Date) {
  const app = toAppCalendarDate(instant);
  const date = new Date(Date.UTC(app.year, app.month - 1, app.day));
  const dayOfWeek = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayOfWeek);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

export function formatAppDateKey(date: CalendarDate | Date) {
  const calendarDate = asCalendarDate(date);
  const month = String(calendarDate.month).padStart(2, "0");
  const day = String(calendarDate.day).padStart(2, "0");
  return `${calendarDate.year}-${month}-${day}`;
}

export function formatAppWeekdayShort(date: CalendarDate | Date, locale?: string) {
  const instant = date instanceof Date
    ? date
    : fromAppCalendarDate(date, { hour: 12 });
  return formatAppInstant(instant, { weekday: "short" }, locale);
}

export function formatAppDayNumeric(date: CalendarDate | Date, locale?: string) {
  const instant = date instanceof Date
    ? date
    : fromAppCalendarDate(date, { hour: 12 });
  return formatAppInstant(instant, { day: "numeric" }, locale);
}

export function calendarDateFromParts(
  year: number,
  month: number,
  day: number,
) {
  return new CalendarDate(year, month, day);
}

function calendarDateFromKey(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match)
    throw new TypeError(`Invalid app date key: ${value}`);
  return calendarDateFromParts(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  );
}

export function enumerateAppDateKeys(startDate: string, endDate: string) {
  const dates: string[] = [];
  let cursor = calendarDateFromKey(startDate);
  const last = calendarDateFromKey(endDate);
  while (cursor.compare(last) <= 0) {
    dates.push(formatAppDateKey(cursor));
    cursor = addAppDays(cursor, 1);
  }
  return dates;
}
