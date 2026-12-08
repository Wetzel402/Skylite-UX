import { CalendarDateTime, fromDate } from "@internationalized/date";
import consola from "consola";
import ical from "ical.js";

import type { ICalEvent } from "../../app/types/calendar";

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
    return ical.Time.fromString(until, undefined).toJSDate();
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
  let nextDate = new Date(startDate);

  while (nextDate <= dateToPass) {
    nextDate = new Date(nextDate);
    nextDate.setDate(nextDate.getDate() + intervalDays);
  }

  return nextDate;
}

function calculateFastPathApproximate(
  rrule: ICalEvent["rrule"],
  previousDueDate: Date | null,
  referenceDate: Date | null,
): Date {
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

  const today = referenceDate ? new Date(referenceDate) : new Date();
  today.setHours(0, 0, 0, 0);

  const baseDate = previousDueDate
    ? new Date(previousDueDate)
    : new Date(today);
  baseDate.setHours(0, 0, 0, 0);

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
    const setDay = (input: Date, dayOfWeek: number): Date => {
      const newDate = new Date(input);
      const currentDay = input.getDay();
      const diff = dayOfWeek - currentDay;
      newDate.setDate(newDate.getDate() + diff);
      return newDate;
    };

    const endOfCurrentWeek = setDay(today, latestSelectedDay);
    const startOfCurrentWeek = setDay(today, 0);

    const canUseCurrentWeek
      = baseDate.getDay() !== 6
        && today.getDay() <= latestSelectedDay
        && baseDate.getDay() < latestSelectedDay
        && baseDate >= startOfCurrentWeek
        && baseDate < endOfCurrentWeek;

    let nextDate = new Date(baseDate);

    if (canUseCurrentWeek) {
      nextDate.setDate(nextDate.getDate() + 1);
      nextDate = new Date(Math.max(nextDate.getTime(), today.getTime()));
    }
    else {
      nextDate = setDay(nextDate, 0);
      nextDate.setDate(nextDate.getDate() + interval * 7);
      let currentDate = new Date(nextDate);
      while (currentDate < today) {
        currentDate = new Date(currentDate);
        currentDate.setDate(currentDate.getDate() + interval * 7);
      }
      nextDate = currentDate;
    }

    let currentDate = new Date(nextDate);
    while (!daysOfWeek.includes(currentDate.getDay())) {
      currentDate = new Date(currentDate);
      currentDate.setDate(currentDate.getDate() + 1);
    }
    nextDate = currentDate;

    return nextDate;
  }

  if (freq === "MONTHLY") {
    let nextDate = new Date(baseDate);
    const bymonthday = rrule.bymonthday?.[0];
    const targetDay = bymonthday || nextDate.getDate();

    const addMonths = (date: Date, months: number): Date => {
      const newDate = new Date(date);
      newDate.setDate(1);
      newDate.setMonth(newDate.getMonth() + months);
      const maxDay = new Date(
        newDate.getFullYear(),
        newDate.getMonth() + 1,
        0,
      ).getDate();
      newDate.setDate(Math.min(targetDay, maxDay));
      return newDate;
    };

    nextDate = addMonths(nextDate, interval);

    let currentDate = new Date(nextDate);
    while (currentDate < today) {
      currentDate = addMonths(currentDate, interval);
    }
    nextDate = currentDate;

    return capAtUntil(nextDate);
  }

  if (freq === "YEARLY") {
    let nextDate = new Date(baseDate);
    nextDate.setFullYear(nextDate.getFullYear() + interval);
    while (nextDate < today) {
      nextDate = new Date(nextDate);
      nextDate.setFullYear(nextDate.getFullYear() + interval);
    }
    return capAtUntil(nextDate);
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

export function calculateNextDueDate(
  rrule: ICalEvent["rrule"],
  originalDTSTART: Date,
  previousDueDate: Date | null = null,
  referenceDate: Date | null = null,
): Date | null {
  if (!rrule || !rrule.freq) {
    throw new Error("Invalid rrule: freq is required");
  }

  const today = referenceDate ? new Date(referenceDate) : new Date();
  today.setHours(0, 0, 0, 0);

  const comparePoint = previousDueDate
    ? new Date(Math.max(previousDueDate.getTime(), today.getTime()))
    : today;
  comparePoint.setHours(0, 0, 0, 0);

  const fastPathApproximate = calculateFastPathApproximate(
    rrule,
    previousDueDate,
    referenceDate,
  );

  try {
    const vevent = new ical.Component(["vevent", [], []]);
    vevent.addPropertyWithValue("uid", "temp");
    vevent.addPropertyWithValue("summary", "temp");

    const dtstart = ical.Time.fromJSDate(originalDTSTART, true);
    vevent.addPropertyWithValue("dtstart", dtstart);

    const { seriesDtstart: _seriesDtstart, ...icalRrule } = rrule;
    const rruleProperty = new ical.Property("rrule", vevent);
    rruleProperty.setValue(icalRrule);
    vevent.addProperty(rruleProperty);

    const expansion = new ical.RecurExpansion({
      component: vevent,
      dtstart,
    });

    let currentTime = expansion.next();
    let iterations = 0;
    const maxIterations = 100;

    while (currentTime && iterations < maxIterations) {
      const currentDate = currentTime.toJSDate();
      currentDate.setHours(0, 0, 0, 0);

      if (currentDate >= fastPathApproximate && currentDate > comparePoint) {
        currentDate.setHours(23, 59, 59, 999);
        return currentDate;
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
    }

    if (iterations >= maxIterations) {
      const untilDate = parseUntilToDate(rrule.until ?? undefined);
      if (untilDate && fastPathApproximate > untilDate) {
        return null;
      }
      fastPathApproximate.setHours(0, 0, 0, 0);
      comparePoint.setHours(0, 0, 0, 0);
      if (fastPathApproximate < comparePoint) {
        return null;
      }
      fastPathApproximate.setHours(23, 59, 59, 999);
      return fastPathApproximate;
    }

    return null;
  }
  catch (error) {
    consola.warn("calculateNextDueDate: RecurExpansion failed, using fast path", {
      error,
      rrule,
      originalDTSTART: originalDTSTART.toISOString(),
    });
    const untilDate = parseUntilToDate(rrule.until ?? undefined);
    if (untilDate && fastPathApproximate > untilDate) {
      return null;
    }
    fastPathApproximate.setHours(0, 0, 0, 0);
    comparePoint.setHours(0, 0, 0, 0);
    if (fastPathApproximate < comparePoint) {
      return null;
    }
    fastPathApproximate.setHours(23, 59, 59, 999);
    return fastPathApproximate;
  }
}
