import { CalendarDate } from "@internationalized/date";
import { getISOWeek } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  addAppDays,
  appDayUtcOrdinal,
  appToday,
  endOfAppCalendarDay,
  enumerateAppDateKeys,
  formatAppDateKey,
  formatAppInstant,
  formatAppTime,
  fromAppCalendarDate,
  getAppHourMinute,
  getAppISOWeek,
  getAppTimezone,
  isSameAppDay,
  parseAppDateInput,
  startOfAppCalendarDay,
  startOfAppWeek,
  toAppCalendarDate,
  toAppZoned,
  utcDayOrdinal,
} from "../../../../app/lib/appTimezone";
import {
  getBrowserTimezone,
  isTimezoneRegistered,
  setBrowserTimezone,
  setTimezoneRegistered,
} from "~/types/global";

const runtimeConfig = {
  public: {
    tz: "America/Chicago",
  },
};

vi.stubGlobal("useRuntimeConfig", () => runtimeConfig);

function registerTimezone(timezone: string) {
  setTimezoneRegistered(true);
  setBrowserTimezone(timezone);
}

beforeEach(() => {
  runtimeConfig.public.tz = "America/Chicago";
});

afterEach(() => {
  setTimezoneRegistered(false);
  setBrowserTimezone("");
  runtimeConfig.public.tz = "America/Chicago";
});

describe("getAppTimezone", () => {
  it("uses the registered timezone when available", () => {
    registerTimezone("America/Chicago");
    expect(getAppTimezone()).toBe("America/Chicago");
    expect(isTimezoneRegistered()).toBe(true);
    expect(getBrowserTimezone()).toBe("America/Chicago");
  });

  it("uses public.tz when registration is absent", () => {
    setTimezoneRegistered(false);
    runtimeConfig.public.tz = "Asia/Tokyo";
    expect(getAppTimezone()).toBe("Asia/Tokyo");
  });

  it("uses public.tz when registration is invalid", () => {
    registerTimezone("Not/AZone");
    runtimeConfig.public.tz = "Asia/Tokyo";
    expect(getAppTimezone()).toBe("Asia/Tokyo");
  });

  it("falls back to America/Chicago when public.tz is invalid", () => {
    setTimezoneRegistered(false);
    runtimeConfig.public.tz = "Not/AZone";
    expect(getAppTimezone()).toBe("America/Chicago");
  });

  it("prefers valid registration over public.tz", () => {
    registerTimezone("Europe/London");
    runtimeConfig.public.tz = "Asia/Tokyo";
    expect(getAppTimezone()).toBe("Europe/London");
  });

  it("returns the memoized zone while registry inputs are stable", () => {
    registerTimezone("America/Chicago");
    expect(getAppTimezone()).toBe("America/Chicago");
    expect(getAppTimezone()).toBe("America/Chicago");
  });

  it("revalidates when the registered timezone changes", () => {
    registerTimezone("America/Chicago");
    expect(getAppTimezone()).toBe("America/Chicago");
    registerTimezone("Asia/Tokyo");
    expect(getAppTimezone()).toBe("Asia/Tokyo");
  });
});

describe("app calendar conversions under host TZ mismatch", () => {
  it("maps UTC instants to America/Chicago calendar days", () => {
    registerTimezone("America/Chicago");

    const wednesdayNightUtc = new Date("2026-01-15T05:30:00.000Z");
    expect(toAppCalendarDate(wednesdayNightUtc).toString()).toBe("2026-01-14");
    expect(formatAppDateKey(wednesdayNightUtc)).toBe("2026-01-14");

    const thursdayMorningUtc = new Date("2026-01-15T06:00:00.000Z");
    expect(toAppCalendarDate(thursdayMorningUtc).toString()).toBe("2026-01-15");
  });

  it("builds real UTC instants from app calendar dates", () => {
    registerTimezone("America/Chicago");

    const midnight = fromAppCalendarDate(new CalendarDate(2026, 1, 15));
    expect(midnight.toISOString()).toBe("2026-01-15T06:00:00.000Z");

    const noon = fromAppCalendarDate(new CalendarDate(2026, 1, 15), {
      hour: 12,
      minute: 0,
    });
    expect(noon.toISOString()).toBe("2026-01-15T18:00:00.000Z");
  });

  it("compares same app days across wall-clock boundaries", () => {
    registerTimezone("America/Chicago");

    const beforeMidnight = new Date("2026-01-15T05:59:00.000Z");
    const afterMidnight = new Date("2026-01-15T06:01:00.000Z");
    const laterSameDay = new Date("2026-01-15T22:00:00.000Z");

    expect(isSameAppDay(beforeMidnight, afterMidnight)).toBe(false);
    expect(isSameAppDay(afterMidnight, laterSameDay)).toBe(true);
    expect(isSameAppDay(afterMidnight, new CalendarDate(2026, 1, 15))).toBe(true);
  });

  it("starts weeks on Sunday in the app calendar", () => {
    registerTimezone("America/Chicago");

    const thursday = new CalendarDate(2026, 1, 15);
    expect(startOfAppWeek(thursday).toString()).toBe("2026-01-11");
    expect(addAppDays(startOfAppWeek(thursday), 6).toString()).toBe("2026-01-17");
  });

  it("formats instants in the app timezone", () => {
    registerTimezone("America/Chicago");

    const instant = new Date("2026-01-15T05:30:00.000Z");
    expect(formatAppInstant(instant, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }, "en-US")).toMatch(/01\/14\/2026/);
  });

  it("formats event times in the app timezone", () => {
    registerTimezone("America/Chicago");

    const lateNight = new Date("2026-12-17T05:00:00.000Z");
    expect(formatAppTime(lateNight, "en-US")).toMatch(/^11:00\s+PM$/);
    expect(formatAppTime(new Date("2026-12-17T06:00:00.000Z"), "en-US")).toMatch(/^12:00\s+AM$/);
    expect(formatAppTime(new Date("2026-07-02T04:15:00.000Z"), "en-US")).toMatch(/^11:15\s+PM$/);
  });

  it("reads hour and minute in the app timezone", () => {
    registerTimezone("America/Chicago");

    const lateNight = new Date("2026-12-17T05:00:00.000Z");
    expect(getAppHourMinute(lateNight)).toEqual({ hour: 23, minute: 0 });
    expect(getAppHourMinute(new Date("2026-12-17T06:00:00.000Z"))).toEqual({ hour: 0, minute: 0 });
  });

  it("computes the ISO week from the app-zone calendar date", () => {
    registerTimezone("America/Chicago");

    const lateNight = new Date("2026-12-17T05:00:00.000Z");
    expect(getAppISOWeek(lateNight)).toBe(51);
    expect(getAppISOWeek(new Date("2027-01-04T05:30:00.000Z"))).toBe(53);
    for (const [y, m, d] of [[2026, 0, 1], [2024, 11, 30], [2021, 0, 3], [2026, 5, 15]]) {
      const noon = new Date(Date.UTC(y!, m!, d!, 18));
      expect(getAppISOWeek(noon)).toBe(getISOWeek(new Date(y!, m!, d!, 12)));
    }
  });

  it("exposes zoned fields for the app timezone", () => {
    registerTimezone("America/Chicago");

    const zoned = toAppZoned(new Date("2026-01-15T05:30:00.000Z"));
    expect(zoned.year).toBe(2026);
    expect(zoned.month).toBe(1);
    expect(zoned.day).toBe(14);
    expect(zoned.hour).toBe(23);
    expect(zoned.minute).toBe(30);
  });

  it("appToday matches the registered zone calendar day", () => {
    registerTimezone("America/Chicago");
    const now = new Date();
    expect(appToday().compare(toAppCalendarDate(now))).toBe(0);
  });
});

describe("issue #105 week today highlight", () => {
  it("treats Chicago Wednesday as today when host is UTC past midnight", () => {
    registerTimezone("America/Chicago");

    const wednesdayChicagoEvening = new Date("2026-01-15T04:00:00.000Z");
    const wednesdayCell = fromAppCalendarDate(new CalendarDate(2026, 1, 14));
    const thursdayCell = fromAppCalendarDate(new CalendarDate(2026, 1, 15));

    expect(isSameAppDay(wednesdayCell, wednesdayChicagoEvening)).toBe(true);
    expect(isSameAppDay(thursdayCell, wednesdayChicagoEvening)).toBe(false);

    const weekStart = startOfAppWeek(toAppCalendarDate(wednesdayChicagoEvening));
    const weekDays = Array.from({ length: 7 }, (_, i) => addAppDays(weekStart, i));
    expect(weekDays.map(day => day.toString())).toEqual([
      "2026-01-11",
      "2026-01-12",
      "2026-01-13",
      "2026-01-14",
      "2026-01-15",
      "2026-01-16",
      "2026-01-17",
    ]);
    expect(weekDays.some(day => isSameAppDay(day, wednesdayChicagoEvening))).toBe(true);
  });

  it("places events near local midnight on the app calendar day", () => {
    registerTimezone("America/Chicago");

    const justBeforeMidnight = new Date("2026-01-15T05:45:00.000Z");
    const justAfterMidnight = new Date("2026-01-15T06:15:00.000Z");

    expect(formatAppDateKey(justBeforeMidnight)).toBe("2026-01-14");
    expect(formatAppDateKey(justAfterMidnight)).toBe("2026-01-15");
  });
});

describe("endOfAppCalendarDay", () => {
  it("emits last millisecond of the app calendar day for Asia/Tokyo", () => {
    registerTimezone("Asia/Tokyo");
    expect(endOfAppCalendarDay(new CalendarDate(2026, 1, 15)).toISOString())
      .toBe("2026-01-15T14:59:59.999Z");
  });

  it("round-trips America/Los_Angeles due dates through app calendar days", () => {
    registerTimezone("America/Los_Angeles");
    const due = endOfAppCalendarDay(new CalendarDate(2026, 1, 15));
    expect(due.toISOString()).toBe("2026-01-16T07:59:59.999Z");
    expect(toAppCalendarDate(due)).toEqual(new CalendarDate(2026, 1, 15));
    expect(formatAppDateKey(due)).toBe("2026-01-15");
  });
});

describe("parseAppDateInput / startOfAppCalendarDay", () => {
  it("parses yyyy-MM-dd client keys as app midnight", () => {
    registerTimezone("America/Los_Angeles");
    const start = parseAppDateInput("2026-01-15");
    expect(start.toISOString()).toBe(startOfAppCalendarDay(new CalendarDate(2026, 1, 15)).toISOString());
  });
});

describe("enumerateAppDateKeys", () => {
  it("keeps a single inclusive day under Asia/Tokyo without host-local shift", () => {
    registerTimezone("Asia/Tokyo");
    expect(enumerateAppDateKeys("2026-11-10", "2026-11-10")).toEqual(["2026-11-10"]);
  });

  it("includes both endpoints for a multi-day range", () => {
    registerTimezone("Asia/Tokyo");
    expect(enumerateAppDateKeys("2026-11-10", "2026-11-12")).toEqual([
      "2026-11-10",
      "2026-11-11",
      "2026-11-12",
    ]);
  });
});

describe("appDayUtcOrdinal / utcDayOrdinal", () => {
  it("maps Tokyo app-midnight cells to the UTC calendar date of the app day", () => {
    registerTimezone("Asia/Tokyo");
    const cell = fromAppCalendarDate(new CalendarDate(2026, 1, 15));
    expect(cell.toISOString()).toBe("2026-01-14T15:00:00.000Z");
    expect(appDayUtcOrdinal(cell)).toBe(utcDayOrdinal(new Date("2026-01-15T00:00:00.000Z")));
    expect(appDayUtcOrdinal(cell)).not.toBe(utcDayOrdinal(cell));
  });
});
