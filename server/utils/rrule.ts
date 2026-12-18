import { CalendarDate, CalendarDateTime, fromDate, getDayOfWeek } from "@internationalized/date";
import consola from "consola";
import ical from "ical.js";

import type { ICalEvent } from "../../app/types/calendar";

import {
  addAppDays,
  endOfAppCalendarDay,
  fromAppCalendarDate,
  getAppTimezone,
  startOfAppCalendarDay,
  toAppCalendarDate,
} from "../../app/lib/appTimezone";

function normalizeUntil(value: string): string {
  if (value.includes("-")) {
    return value;
  }
  try {
    return ical.Recur.fromString(`FREQ=DAILY;UNTIL=${value}`).until?.toString() ?? value;
  }
  catch {
    return value;
  }
}

function untilToIcalString(until: string): string {
  if (!until.includes("-")) {
    return until;
  }
  try {
    return ical.Time.fromString(until, undefined).toICALString();
  }
  catch {
    return until;
  }
}

function parseUntilToDate(until: string | undefined): Date | null {
  if (!until) {
    return null;
  }
  try {
    const untilICal = ical.Time.fromString(until, undefined);
    if (untilICal.isDate) {
      return endOfAppCalendarDay(new CalendarDate(
        untilICal.year,
        untilICal.month,
        untilICal.day,
      ));
    }
    return untilICal.toJSDate();
  }
  catch {
    return null;
  }
}

function toFloatingTime(date: Date, timeZone: string): ical.Time {
  const local = fromDate(date, timeZone);
  return ical.Time.fromData({
    year: local.year,
    month: local.month,
    day: local.day,
    hour: local.hour,
    minute: local.minute,
    second: local.second,
    isDate: false,
  });
}

function fromFloatingTime(time: ical.Time, timeZone: string): Date {
  return new CalendarDateTime(
    time.year,
    time.month,
    time.day,
    time.hour,
    time.minute,
    time.second,
  ).toDate(timeZone);
}

function untilInZone(until: string | undefined, timeZone: string): string | undefined {
  if (!until)
    return until;
  const normalized = normalizeUntil(until);
  if (!normalized.endsWith("Z"))
    return normalized;
  const untilDate = parseUntilToDate(normalized);
  return untilDate ? toFloatingTime(untilDate, timeZone).toString() : normalized;
}

function advancePastDate(
  startDate: Date,
  dateToPass: Date,
  intervalDays: number,
): Date {
  if (intervalDays <= 0) {
    throw new Error("intervalDays must be positive");
  }
  let nextDate = startOfAppCalendarDay(startDate);
  const pass = startOfAppCalendarDay(dateToPass);

  while (nextDate <= pass) {
    nextDate = fromAppCalendarDate(addAppDays(toAppCalendarDate(nextDate), intervalDays));
  }

  return nextDate;
}

function calculateFastPathApproximate(
  rrule: ICalEvent["rrule"],
  previousDueDate: Date | null,
  referenceDate: Date | null,
): Date | null {
  if (!rrule || !rrule.freq) {
    throw new Error("Invalid rrule: freq is required");
  }

  const untilDate = parseUntilToDate(rrule.until ?? undefined);
  const capAtUntil = (d: Date): Date => {
    if (untilDate && d > untilDate) {
      return untilDate;
    }
    return d;
  };

  const today = startOfAppCalendarDay(referenceDate ? new Date(referenceDate) : new Date());

  const baseDate = startOfAppCalendarDay(
    previousDueDate
      ? new Date(previousDueDate)
      : new Date(today),
  );

  const freq = rrule.freq.toUpperCase();
  const interval = rrule.interval || 1;

  if (freq === "DAILY") {
    if (previousDueDate) {
      const comparePoint = new Date(
        Math.max(baseDate.getTime(), today.getTime()),
      );
      return capAtUntil(advancePastDate(baseDate, comparePoint, interval));
    }
    return capAtUntil(advancePastDate(today, today, interval));
  }

  if (freq === "WEEKLY") {
    if (!rrule.byday || rrule.byday.length === 0) {
      if (previousDueDate) {
        const comparePoint = new Date(
          Math.max(baseDate.getTime(), today.getTime()),
        );
        return advancePastDate(baseDate, comparePoint, interval * 7);
      }
      return advancePastDate(today, today, interval * 7);
    }

    const dayNames = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    const daysOfWeek = rrule.byday
      .map((day) => {
        const dayStr = day.replace(/^[+-]?\d+/, "");
        return dayNames.indexOf(dayStr);
      })
      .filter(day => day !== -1)
      .sort((a, b) => a - b);

    if (daysOfWeek.length === 0) {
      if (previousDueDate) {
        const comparePoint = new Date(
          Math.max(baseDate.getTime(), today.getTime()),
        );
        return advancePastDate(baseDate, comparePoint, interval * 7);
      }
      return advancePastDate(today, today, interval * 7);
    }

    const latestSelectedDay = daysOfWeek[daysOfWeek.length - 1] ?? 0;
    const appWeekday = (input: Date) => getDayOfWeek(toAppCalendarDate(input), "en-US");
    const addAppCalendarDays = (input: Date, days: number) =>
      fromAppCalendarDate(addAppDays(toAppCalendarDate(input), days));
    const setDay = (input: Date, dayOfWeek: number) =>
      addAppCalendarDays(input, dayOfWeek - appWeekday(input));

    const endOfCurrentWeek = setDay(today, latestSelectedDay);
    const startOfCurrentWeek = setDay(today, 0);

    const canUseCurrentWeek
      = appWeekday(baseDate) !== 6
        && appWeekday(today) <= latestSelectedDay
        && appWeekday(baseDate) < latestSelectedDay
        && baseDate >= startOfCurrentWeek
        && baseDate < endOfCurrentWeek;

    let nextDate = new Date(baseDate);

    if (canUseCurrentWeek) {
      nextDate = addAppCalendarDays(nextDate, 1);
      nextDate = new Date(Math.max(nextDate.getTime(), today.getTime()));
    }
    else {
      nextDate = setDay(nextDate, 0);
      nextDate = addAppCalendarDays(nextDate, interval * 7);
      let currentDate = new Date(nextDate);
      while (currentDate < today) {
        currentDate = addAppCalendarDays(currentDate, interval * 7);
      }
      nextDate = currentDate;
    }

    let currentDate = new Date(nextDate);
    while (!daysOfWeek.includes(appWeekday(currentDate))) {
      currentDate = addAppCalendarDays(currentDate, 1);
    }
    nextDate = currentDate;

    return nextDate;
  }

  if (freq === "MONTHLY") {
    const base = toAppCalendarDate(baseDate);
    const todayCal = toAppCalendarDate(today);
    const dayNames = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    const rawOrdinalByday = (rrule.byday ?? []).flatMap((token) => {
      const match = /^(-?\d+)(SU|MO|TU|WE|TH|FR|SA)$/.exec(token);
      if (!match) {
        return [];
      }
      const weekday = dayNames.indexOf(match[2]!);
      if (weekday === -1) {
        return [];
      }
      return [{ n: Number(match[1]), weekday }];
    });
    const ordinalByday = rawOrdinalByday.filter(o => o.n !== 0 && Math.abs(o.n) <= 5);

    if (rawOrdinalByday.length > 0 && ordinalByday.length === 0) {
      return null;
    }

    if (ordinalByday.length > 0) {
      const placeOrdinal = (monthStart: CalendarDate) => {
        const maxDay = monthStart.add({ months: 1 }).subtract({ days: 1 }).day;
        let earliest: CalendarDate | null = null;
        for (const { n, weekday } of ordinalByday) {
          const firstWeekday = getDayOfWeek(monthStart, "en-US");
          let day: number;
          if (n > 0) {
            day = 1 + ((weekday - firstWeekday + 7) % 7) + (n - 1) * 7;
          }
          else {
            const lastDay = new CalendarDate(monthStart.year, monthStart.month, maxDay);
            const lastWeekday = getDayOfWeek(lastDay, "en-US");
            day = maxDay - ((lastWeekday - weekday + 7) % 7) + (n + 1) * 7;
          }
          if (day < 1 || day > maxDay) {
            continue;
          }
          const candidate = new CalendarDate(monthStart.year, monthStart.month, day);
          if (!earliest || candidate.compare(earliest) < 0) {
            earliest = candidate;
          }
        }
        return earliest;
      };

      const untilCal = untilDate ? toAppCalendarDate(untilDate) : null;
      const maxSteps = 120;
      let monthCursor = new CalendarDate(base.year, base.month, 1).add({ months: interval });
      const todayMonth = new CalendarDate(todayCal.year, todayCal.month, 1);
      if (monthCursor.compare(todayMonth) < 0) {
        const monthsDiff
          = (todayMonth.year - monthCursor.year) * 12
            + (todayMonth.month - monthCursor.month);
        const skip = Math.floor(monthsDiff / interval) * interval;
        if (skip > 0) {
          monthCursor = monthCursor.add({ months: skip });
        }
      }
      let next = placeOrdinal(monthCursor);
      let steps = 0;
      while ((!next || next.compare(todayCal) < 0) && steps < maxSteps) {
        if (untilCal && monthCursor.compare(untilCal) > 0) {
          return null;
        }
        monthCursor = monthCursor.add({ months: interval });
        steps++;
        next = placeOrdinal(monthCursor);
      }

      if (!next || next.compare(todayCal) < 0) {
        return null;
      }
      if (untilCal && next.compare(untilCal) > 0) {
        return null;
      }

      return capAtUntil(fromAppCalendarDate(next));
    }

    const bymonthday = rrule.bymonthday?.[0];
    const targetDay = bymonthday || base.day;

    const addMonths = (date: CalendarDate, months: number) => {
      const monthStart = new CalendarDate(date.year, date.month, 1).add({ months });
      const maxDay = monthStart.add({ months: 1 }).subtract({ days: 1 }).day;
      const day = targetDay < 0
        ? maxDay + targetDay + 1
        : Math.min(targetDay, maxDay);
      return new CalendarDate(
        monthStart.year,
        monthStart.month,
        day,
      );
    };

    let next = addMonths(base, interval);
    while (next.compare(todayCal) < 0) {
      next = addMonths(next, interval);
    }

    return capAtUntil(fromAppCalendarDate(next));
  }

  if (freq === "YEARLY") {
    const base = toAppCalendarDate(baseDate);
    const todayCal = toAppCalendarDate(today);
    const bymonthday = rrule.bymonthday?.[0];
    const targetDay = bymonthday || base.day;

    const addYears = (date: CalendarDate, years: number) => {
      const monthStart = new CalendarDate(date.year, date.month, 1).add({ years });
      const maxDay = monthStart.add({ months: 1 }).subtract({ days: 1 }).day;
      const day = targetDay < 0
        ? maxDay + targetDay + 1
        : Math.min(targetDay, maxDay);
      return new CalendarDate(
        monthStart.year,
        monthStart.month,
        day,
      );
    };

    let next = addYears(base, interval);
    while (next.compare(todayCal) < 0) {
      next = addYears(next, interval);
    }

    return capAtUntil(fromAppCalendarDate(next));
  }

  return capAtUntil(today);
}

export function parseRRuleString(rruleString: string): ICalEvent["rrule"] | undefined {
  if (!rruleString) {
    return undefined;
  }

  const cleanRRule = rruleString.replace(/^RRULE:/i, "").trim();

  if (!cleanRRule) {
    return undefined;
  }

  const parts = cleanRRule.split(";");
  const rruleObj: ICalEvent["rrule"] = {
    freq: "",
  };

  for (const part of parts) {
    const [key, value] = part.split("=");
    if (!key || !value) {
      continue;
    }

    const upperKey = key.toUpperCase();

    switch (upperKey) {
      case "FREQ":
        rruleObj.freq = value.toUpperCase();
        break;

      case "INTERVAL":
        rruleObj.interval = Number.parseInt(value, 10);
        break;

      case "BYDAY":
        rruleObj.byday = value.split(",").map(day => day.toUpperCase());
        break;

      case "BYMONTH":
        rruleObj.bymonth = value.split(",").map(month => Number.parseInt(month, 10));
        break;

      case "COUNT":
        rruleObj.count = Number.parseInt(value, 10);
        break;

      case "UNTIL":
        rruleObj.until = normalizeUntil(value);
        break;
    }
  }

  if (!rruleObj.freq) {
    return undefined;
  }

  return rruleObj;
}

export function rruleObjectToString(rrule: {
  freq: string;
  interval?: number;
  byday?: string[];
  bymonth?: number[];
  count?: number;
  until?: string;
}): string {
  const parts = [`FREQ=${rrule.freq.toUpperCase()}`];

  if (rrule.interval && rrule.interval > 1) {
    parts.push(`INTERVAL=${rrule.interval}`);
  }

  if (rrule.count) {
    parts.push(`COUNT=${rrule.count}`);
  }

  if (rrule.until) {
    parts.push(`UNTIL=${untilToIcalString(rrule.until)}`);
  }

  if (rrule.byday && rrule.byday.length > 0) {
    parts.push(`BYDAY=${rrule.byday.join(",")}`);
  }

  if (rrule.bymonth && rrule.bymonth.length > 0) {
    parts.push(`BYMONTH=${rrule.bymonth.join(",")}`);
  }

  return `RRULE:${parts.join(";")}`;
}

export function getCalendarSyncWindow(now: Date = new Date()): { start: Date; end: Date } {
  return {
    start: new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()),
    end: new Date(now.getFullYear() + 2, now.getMonth(), now.getDate()),
  };
}

export function expandRecurringEvents<T extends {
  id: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  ical_event?: ICalEvent;
}>(events: T[], startDate: Date, endDate: Date, timeZone = "UTC"): T[] {
  const expandedEvents: T[] = [];

  for (const event of events) {
    if (!event.ical_event?.rrule) {
      expandedEvents.push(event);
      continue;
    }

    try {
      const zone = event.allDay ? "UTC" : timeZone;
      const vevent = new ical.Component(["vevent", [], []]);
      vevent.addPropertyWithValue("uid", event.ical_event.uid);
      vevent.addPropertyWithValue("summary", event.ical_event.summary);
      vevent.addPropertyWithValue("description", event.ical_event.description);
      vevent.addPropertyWithValue("location", event.ical_event.location);

      const dtstart = toFloatingTime(new Date(event.start), zone);
      vevent.addPropertyWithValue("dtstart", dtstart);
      const dtend = toFloatingTime(new Date(event.end), zone);
      vevent.addPropertyWithValue("dtend", dtend);

      const rrule = new ical.Property("rrule", vevent);
      rrule.setValue({
        ...event.ical_event.rrule,
        until: untilInZone(event.ical_event.rrule.until, zone),
      });
      vevent.addProperty(rrule);

      const expansion = new ical.RecurExpansion({
        component: vevent,
        dtstart,
      });

      const duration = new Date(event.end).getTime() - new Date(event.start).getTime();
      let count = 0;
      let iterations = 0;
      const maxInstances = 2000;
      const maxIterations = 50000;

      while (count < maxInstances && iterations++ < maxIterations) {
        const currentTime = expansion.next();

        if (!currentTime) {
          break;
        }

        const currentDate = fromFloatingTime(currentTime, zone);

        if (currentDate > endDate) {
          break;
        }

        if (currentDate >= startDate) {
          const newEnd = new Date(currentDate.getTime() + duration);

          expandedEvents.push({
            ...event,
            id: `${event.id}-${ical.Time.fromJSDate(currentDate, true).toICALString()}`,
            start: currentDate,
            end: newEnd,
            ical_event: {
              ...event.ical_event,
              dtstart: ical.Time.fromJSDate(currentDate, true).toString(),
              dtend: ical.Time.fromJSDate(newEnd, true).toString(),
            },
          });
          count++;
        }
      }
    }
    catch (error) {
      consola.warn("Failed to expand recurring event:", error);
      expandedEvents.push(event);
    }
  }

  return expandedEvents;
}

function resolveFallbackDueDate(
  rrule: ICalEvent["rrule"],
  fastPathApproximate: Date,
  comparePoint: Date,
  referenceDate: Date | null,
): Date | null {
  const untilDate = parseUntilToDate(rrule?.until ?? undefined);
  let candidate = fastPathApproximate;
  if (untilDate && candidate > untilDate) {
    return null;
  }
  if (candidate <= comparePoint) {
    const recomputed = calculateFastPathApproximate(
      rrule,
      comparePoint,
      referenceDate ?? comparePoint,
    );
    if (!recomputed) {
      return null;
    }
    candidate = startOfAppCalendarDay(recomputed);
  }
  if (untilDate && candidate > untilDate) {
    return null;
  }
  if (candidate <= comparePoint) {
    return null;
  }
  return endOfAppCalendarDay(candidate);
}

function createRecurExpansion(
  rrule: NonNullable<ICalEvent["rrule"]>,
  seriesStart: Date,
  zone: string,
) {
  const vevent = new ical.Component(["vevent", [], []]);
  vevent.addPropertyWithValue("uid", "temp");
  vevent.addPropertyWithValue("summary", "temp");

  const dtstart = toFloatingTime(seriesStart, zone);
  vevent.addPropertyWithValue("dtstart", dtstart);

  const { seriesDtstart: _seriesDtstart, ...icalRrule } = rrule;
  const rruleProperty = new ical.Property("rrule", vevent);
  rruleProperty.setValue({
    ...icalRrule,
    until: untilInZone(icalRrule.until, zone),
  });
  vevent.addProperty(rruleProperty);

  return new ical.RecurExpansion({
    component: vevent,
    dtstart,
  });
}

function occurrenceMatchesRuleFilters(
  rrule: NonNullable<ICalEvent["rrule"]>,
  occurrence: Date,
) {
  if (rrule.byday && rrule.byday.length > 0) {
    const dayNames = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    const weekday = dayNames[getDayOfWeek(toAppCalendarDate(occurrence), "en-US")];
    const matches = rrule.byday.some((token) => {
      const dayStr = token.replace(/^[+-]?\d+/, "");
      return dayStr === weekday;
    });
    if (!matches)
      return false;
  }

  if (rrule.bymonth && rrule.bymonth.length > 0) {
    const month = toAppCalendarDate(occurrence).month;
    if (!rrule.bymonth.includes(month))
      return false;
  }

  if (rrule.bymonthday && rrule.bymonthday.length > 0) {
    const calendar = toAppCalendarDate(occurrence);
    const lastDay = new CalendarDate(calendar.year, calendar.month, 1)
      .add({ months: 1 })
      .subtract({ days: 1 })
      .day;
    const matches = rrule.bymonthday.some((day) => {
      const resolved = day < 0 ? lastDay + day + 1 : day;
      return resolved === calendar.day;
    });
    if (!matches)
      return false;
  }

  return true;
}

export function calculateFirstDueDate(
  rrule: ICalEvent["rrule"],
  referenceDate: Date,
): Date | null {
  if (!rrule || !rrule.freq) {
    throw new Error("Invalid rrule: freq is required");
  }

  const today = startOfAppCalendarDay(referenceDate);
  const zone = getAppTimezone();

  try {
    const expansion = createRecurExpansion(rrule, today, zone);
    let candidate = expansion.next();
    let iterations = 0;
    const maxIterations = 366;

    while (candidate && iterations < maxIterations) {
      const occurrence = startOfAppCalendarDay(fromFloatingTime(candidate, zone));
      if (occurrenceMatchesRuleFilters(rrule, occurrence))
        return endOfAppCalendarDay(occurrence);
      candidate = expansion.next();
      iterations++;
    }

    return null;
  }
  catch (error) {
    consola.warn("calculateFirstDueDate: RecurExpansion failed, using next occurrence", {
      error,
      rrule,
    });
  }

  return calculateNextDueDate(rrule, today, null, today);
}

export function calculateNextDueDate(
  rrule: ICalEvent["rrule"],
  originalDTSTART: Date,
  previousDueDate: Date | null = null,
  referenceDate: Date | null = null,
): Date | null {
  if (!rrule || !rrule.freq) {
    throw new Error("Invalid rrule: freq is required");
  }

  const seriesStart = startOfAppCalendarDay(originalDTSTART);
  const today = startOfAppCalendarDay(referenceDate ? new Date(referenceDate) : new Date());

  const comparePoint = startOfAppCalendarDay(
    previousDueDate
      ? new Date(Math.max(previousDueDate.getTime(), today.getTime()))
      : today,
  );

  const fastPathResult = calculateFastPathApproximate(
    rrule,
    previousDueDate,
    referenceDate,
  );
  if (!fastPathResult) {
    return null;
  }
  const fastPathApproximate = startOfAppCalendarDay(fastPathResult);
  const zone = getAppTimezone();

  try {
    const expansion = createRecurExpansion(rrule, seriesStart, zone);

    let currentTime = expansion.next();
    let iterations = 0;
    const maxIterations = 100;

    while (currentTime && iterations < maxIterations) {
      const currentDate = startOfAppCalendarDay(fromFloatingTime(currentTime, zone));

      if (currentDate >= fastPathApproximate && currentDate > comparePoint) {
        return endOfAppCalendarDay(currentDate);
      }

      currentTime = expansion.next();
      iterations++;
    }

    if (iterations >= maxIterations) {
      consola.warn("calculateNextDueDate: Hit iteration limit, using fallback", {
        rrule,
        originalDTSTART: originalDTSTART.toISOString(),
        previousDueDate: previousDueDate?.toISOString() || null,
        approximateDate: fastPathApproximate.toISOString(),
        iterations,
      });
      return resolveFallbackDueDate(
        rrule,
        fastPathApproximate,
        comparePoint,
        referenceDate,
      );
    }

    return null;
  }
  catch (error) {
    consola.warn("calculateNextDueDate: RecurExpansion failed, using fast path", {
      error,
      rrule,
      originalDTSTART: originalDTSTART.toISOString(),
    });
    return resolveFallbackDueDate(
      rrule,
      fastPathApproximate,
      comparePoint,
      referenceDate,
    );
  }
}
