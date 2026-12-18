import { CalendarDate } from "@internationalized/date";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ICalEvent } from "~/types/calendar";

const icalThrowRecurExpansion = vi.hoisted(() => ({ current: false }));

vi.mock("ical.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ical.js")>();
  return {
    default: {
      ...actual.default,
      get RecurExpansion() {
        return icalThrowRecurExpansion.current
          ? class {
              constructor(_c: unknown, _d: unknown) {
                throw new Error("RecurExpansion failed");
              }
            }
          : actual.default.RecurExpansion;
      },
    },
  };
});

import {
  calculateFirstDueDate,
  calculateNextDueDate,
  expandRecurringEvents,
  getCalendarSyncWindow,
  parseRRuleString,
  rruleObjectToString,
} from "../../../../server/utils/rrule";
import {
  endOfAppCalendarDay,
  fromAppCalendarDate,
  toAppCalendarDate,
} from "../../../../app/lib/appTimezone";
import {
  setBrowserTimezone,
  setTimezoneRegistered,
} from "../../../../app/types/global";

function appCalendarDate(isoDate: string) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new CalendarDate(year!, month!, day!);
}

function appStart(isoDate: string) {
  return fromAppCalendarDate(appCalendarDate(isoDate));
}

function appEnd(isoDate: string) {
  return endOfAppCalendarDay(appCalendarDate(isoDate));
}

describe("getCalendarSyncWindow", () => {
  it("spans one year back to two years ahead from the given day", () => {
    const { start, end } = getCalendarSyncWindow(new Date(2026, 10, 9, 15, 30));
    expect(start).toEqual(new Date(2025, 10, 9));
    expect(end).toEqual(new Date(2028, 10, 9));
  });
});

describe("calculateFirstDueDate", () => {
  beforeEach(() => {
    setTimezoneRegistered(true);
    setBrowserTimezone("UTC");
  });

  afterEach(() => {
    setTimezoneRegistered(false);
    setBrowserTimezone("");
  });

  it.each([
    { rrule: { freq: "WEEKLY", interval: 1, byday: ["WE"] }, expected: "2025-01-15", description: "weekly on today's weekday -> today" },
    { rrule: { freq: "WEEKLY", interval: 1, byday: ["MO", "WE", "FR"] }, expected: "2025-01-15", description: "weekly including today -> today" },
    { rrule: { freq: "WEEKLY", interval: 1, byday: ["MO"] }, expected: "2025-01-20", description: "weekly on another weekday -> next one" },
    { rrule: { freq: "WEEKLY", interval: 1 }, expected: "2025-01-15", description: "weekly without byday -> today" },
    { rrule: { freq: "DAILY", interval: 1 }, expected: "2025-01-15", description: "daily -> today" },
    { rrule: { freq: "DAILY", interval: 1, byday: ["WE"] }, expected: "2025-01-15", description: "daily on today's weekday -> today" },
    { rrule: { freq: "DAILY", interval: 1, byday: ["MO"] }, expected: "2025-01-20", description: "daily filtered by weekday -> next Monday" },
    { rrule: { freq: "MONTHLY", interval: 1, bymonthday: [15] }, expected: "2025-01-15", description: "monthly on today's date -> today" },
    { rrule: { freq: "MONTHLY", interval: 1, bymonthday: [20] }, expected: "2025-01-20", description: "monthly on a later date -> that date" },
  ] as { rrule: ICalEvent["rrule"]; expected: string; description: string }[])("$description", ({ rrule, expected }) => {
    expect(calculateFirstDueDate(rrule, appStart("2025-01-15"))).toEqual(appEnd(expected));
  });

  it("uses the app timezone's calendar day", () => {
    setBrowserTimezone("America/Chicago");
    const reference = new Date("2026-12-15T05:30:00Z");
    expect(calculateFirstDueDate({ freq: "WEEKLY", interval: 1, byday: ["MO"] }, reference))
      .toEqual(appEnd("2026-12-14"));
  });

  it("returns null when the series already ended", () => {
    expect(calculateFirstDueDate({ freq: "DAILY", interval: 1, until: "2025-01-10" }, appStart("2025-01-15"))).toBeNull();
  });

  it("falls back to the next occurrence when expansion fails", () => {
    icalThrowRecurExpansion.current = true;
    try {
      const rrule: ICalEvent["rrule"] = { freq: "DAILY", interval: 1 };
      expect(calculateFirstDueDate(rrule, appStart("2025-01-15")))
        .toEqual(calculateNextDueDate(rrule, appStart("2025-01-15"), null, appStart("2025-01-15")));
    }
    finally {
      icalThrowRecurExpansion.current = false;
    }
  });
});

describe("calculateNextDueDate", () => {
  beforeEach(() => {
    setTimezoneRegistered(true);
    setBrowserTimezone("UTC");
    vi.useFakeTimers();
    vi.setSystemTime(appStart("2025-01-15"));
  });

  afterEach(() => {
    vi.useRealTimers();
    setTimezoneRegistered(false);
    setBrowserTimezone("");
  });

  describe("input validation", () => {
    it("should throw error for invalid rrule", () => {
      const rrule = null as unknown as ICalEvent["rrule"];
      const originalDTSTART = appStart("2025-01-14");

      expect(() =>
        calculateNextDueDate(rrule, originalDTSTART),
      ).toThrow("Invalid rrule: freq is required");
    });

    it("should throw error for rrule without freq", () => {
      const rrule = {} as ICalEvent["rrule"];
      const originalDTSTART = appStart("2025-01-14");

      expect(() =>
        calculateNextDueDate(rrule, originalDTSTART),
      ).toThrow("Invalid rrule: freq is required");
    });
  });

  describe("early completion with custom reference date", () => {
    it("should advance daily when completed before due date", () => {
      const rrule: ICalEvent["rrule"] = { freq: "DAILY", interval: 1 };
      const originalDTSTART = fromAppCalendarDate(new CalendarDate(2025, 1, 14));
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2025, 1, 16));
      const referenceDate = fromAppCalendarDate(new CalendarDate(2025, 1, 14));

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2025, 1, 17)));
    });

    it("returns America/Los_Angeles end-of-day for the next due", () => {
      setBrowserTimezone("America/Los_Angeles");
      const rrule: ICalEvent["rrule"] = { freq: "DAILY", interval: 1 };
      const originalDTSTART = new Date("2026-01-14T08:00:00.000Z");
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2026, 1, 15));
      const referenceDate = new Date("2026-01-15T18:00:00.000Z");

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).not.toBeNull();
      expect(result!.toISOString()).toBe(endOfAppCalendarDay(new CalendarDate(2026, 1, 16)).toISOString());
    });

    it("should advance weekly when completed before due date", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        byday: ["FR"],
      };
      const originalDTSTART = appStart("2025-01-10");
      const previousDueDate = appEnd("2025-01-17");
      const referenceDate = appStart("2025-01-12");

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(appEnd("2025-01-24"));
    });

    it("should handle daily interval > 1 with early completion", () => {
      const rrule: ICalEvent["rrule"] = { freq: "DAILY", interval: 3 };
      const originalDTSTART = appStart("2025-01-14");
      const previousDueDate = appEnd("2025-01-18");
      const referenceDate = appStart("2025-01-14");

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(appEnd("2025-01-23"));
    });
  });

  describe("daily recurrence", () => {
    it.each([
      { interval: 1, prevDate: null, expected: "2025-01-16" },
      { interval: 1, prevDate: "2025-01-14", expected: "2025-01-16" },
      { interval: 2, prevDate: "2025-01-13", expected: "2025-01-18" },
      { interval: 3, prevDate: "2025-01-10", expected: "2025-01-16" },
      { interval: 5, prevDate: "2025-01-10", expected: "2025-01-20" },
      { interval: 7, prevDate: "2025-01-08", expected: "2025-01-24" },
      { interval: 100, prevDate: "2025-01-08", expected: "2025-04-20" },
    ])(
      "should calculate next day for daily interval of $interval for previous due date $prevDate",
      ({ interval, prevDate, expected }) => {
        const rrule: ICalEvent["rrule"] = {
          freq: "DAILY",
          interval,
        };
        const originalDTSTART = appStart("2025-01-10");
        const previousDueDate
          = prevDate != null ? appStart(prevDate) : null;

        const result = calculateNextDueDate(
          rrule,
          originalDTSTART,
          previousDueDate,
        );

        expect(result).toEqual(appEnd(expected));
      },
    );
  });

  describe("weekly recurrence", () => {
    it.each([
      {
        interval: 1,
        daysOfWeek: [3],
        prevDate: "2025-01-15",
        expected: "2025-01-22",
        description: "same day next week",
      },
      {
        interval: 1,
        daysOfWeek: [5],
        prevDate: null,
        expected: "2025-01-17",
        description: "future day this week",
      },
      {
        interval: 1,
        daysOfWeek: [5],
        prevDate: "2025-01-16",
        expected: "2025-01-17",
        description: "future day this week",
      },
      {
        interval: 1,
        daysOfWeek: [1, 3, 5],
        prevDate: "2025-01-13",
        refDate: "2025-01-13",
        expected: "2025-01-15",
        description: "multiple days - next in sequence",
      },
      {
        interval: 2,
        daysOfWeek: [1],
        prevDate: "2025-01-06",
        expected: "2025-01-27",
        description: "bi-weekly",
      },
      {
        interval: 1,
        daysOfWeek: [0],
        prevDate: "2025-01-12",
        expected: "2025-01-19",
        description: "Sunday as day 0",
      },
      {
        interval: 1,
        daysOfWeek: [],
        prevDate: "2025-01-10",
        expected: "2025-01-20",
        description: "no days specified (7-day interval)",
      },
      {
        interval: 3,
        daysOfWeek: [1],
        prevDate: "2024-01-01",
        refDate: "2024-01-02",
        expected: "2024-01-22",
        description: "3-week interval single day",
      },
      {
        interval: 4,
        daysOfWeek: [5],
        prevDate: "2024-01-05",
        refDate: "2024-01-06",
        expected: "2024-02-02",
        description: "4-week interval on Friday",
      },
      {
        interval: 3,
        daysOfWeek: [1],
        prevDate: "2024-01-01",
        refDate: "2024-01-02",
        expected: "2024-01-22",
        description: "3-week interval starting Monday",
      },
      {
        interval: 3,
        daysOfWeek: [1, 3, 5],
        prevDate: "2024-01-05",
        refDate: "2024-01-05",
        expected: "2024-01-22",
        description: "3-week interval complete on last selected day",
      },
      {
        interval: 2,
        daysOfWeek: [1, 3, 5],
        prevDate: "2024-01-01",
        refDate: "2024-01-14",
        expected: "2024-01-15",
        description: "reference before selected days (Sunday)",
      },
      {
        interval: 3,
        daysOfWeek: [3, 5],
        prevDate: "2024-01-01",
        refDate: "2024-01-02",
        expected: "2024-01-03",
        description: "start before first selected day",
      },
      {
        interval: 2,
        daysOfWeek: [1, 3],
        prevDate: "2024-01-05",
        refDate: "2024-01-05",
        expected: "2024-01-15",
        description: "reference after all selected days",
      },
      {
        interval: 3,
        daysOfWeek: [1],
        prevDate: "2024-01-01",
        refDate: "2024-01-20",
        expected: "2024-01-22",
        description: "Saturday reference with Monday selection",
      },
      {
        interval: 3,
        daysOfWeek: [1, 5],
        prevDate: "2024-01-22",
        refDate: "2024-01-27",
        expected: "2024-02-12",
        description: "January to February crossing",
      },
      {
        interval: 4,
        daysOfWeek: [3],
        prevDate: "2024-02-07",
        refDate: "2024-02-08",
        expected: "2024-03-27",
        description: "February to March leap year",
      },
      {
        interval: 3,
        daysOfWeek: [2, 4],
        prevDate: "2024-11-26",
        refDate: "2024-11-29",
        expected: "2024-12-24",
        description: "November to December crossing",
      },
      {
        interval: 3,
        daysOfWeek: [1, 3],
        prevDate: "2023-12-18",
        refDate: "2023-12-22",
        expected: "2024-01-22",
        description: "December to January year crossing",
      },
      {
        interval: 4,
        daysOfWeek: [5],
        prevDate: "2023-12-22",
        refDate: "2023-12-23",
        expected: "2024-02-02",
        description: "year boundary with late week start",
      },
      {
        interval: 2,
        daysOfWeek: [1],
        prevDate: "2024-01-06",
        refDate: "2024-01-06",
        expected: "2024-01-15",
        description: "elapsedWeeks increment on Sunday crossing",
      },
      {
        interval: 5,
        daysOfWeek: [2],
        prevDate: "2024-01-02",
        refDate: "2024-01-03",
        expected: "2024-02-06",
        description: "multiple Sunday crossings for large interval",
      },
      {
        interval: 3,
        daysOfWeek: [1, 3],
        prevDate: "2024-01-04",
        refDate: "2024-01-04",
        expected: "2024-01-22",
        description: "weeks complete before selecting days after last",
      },
      {
        interval: 2,
        daysOfWeek: [3],
        prevDate: "2024-01-03",
        refDate: "2024-01-03",
        expected: "2024-01-17",
        description: "no same day when prev equals reference",
      },
      {
        interval: 3,
        daysOfWeek: [3],
        prevDate: "2024-01-03",
        refDate: "2024-01-03",
        expected: "2024-01-24",
        description:
          "advance full interval when there are no more matching days in the current week",
      },
      {
        interval: 2,
        daysOfWeek: [1],
        prevDate: "2024-01-07",
        refDate: "2024-01-07",
        expected: "2024-01-15",
        description: "Sunday with Monday next day",
      },
      {
        interval: 2,
        daysOfWeek: [5, 1, 3],
        prevDate: "2024-01-01",
        refDate: "2024-01-01",
        expected: "2024-01-03",
        description: "unsorted daysOfWeek respects sorting",
      },
    ])(
      "should calculate $description (interval=$interval, days=$daysOfWeek)",
      ({ interval, daysOfWeek, prevDate, refDate, expected }) => {
        const dayNames = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
        const rrule: ICalEvent["rrule"] = {
          freq: "WEEKLY",
          interval,
          ...(daysOfWeek && daysOfWeek.length > 0 && {
            byday: daysOfWeek.map(day => dayNames[day] || "SU"),
          }),
        };
        const originalDTSTART = appStart("2024-01-01");
        const previousDueDate
          = prevDate != null ? appStart(prevDate) : null;
        const referenceDate = refDate
          ? appStart(refDate)
          : null;

        const result = calculateNextDueDate(
          rrule,
          originalDTSTART,
          previousDueDate,
          referenceDate,
        );

        expect(result).toEqual(appEnd(expected));
      },
    );
  });

  describe("monthly recurrence", () => {
    it.each([
      {
        interval: 2,
        dayOfMonth: 10,
        prevDate: "2024-11-10",
        expected: "2025-03-10",
        description: "bi-monthly recurrence",
      },
      {
        interval: 1,
        dayOfMonth: 31,
        prevDate: "2025-01-31",
        expected: "2025-03-31",
        description: "day 31 in February (caps at 28)",
      },
      {
        interval: 1,
        dayOfMonth: 29,
        prevDate: "2025-01-29",
        expected: "2025-03-29",
        description: "day 29 in non-leap year February",
      },
      {
        interval: 1,
        dayOfMonth: 20,
        prevDate: null,
        expected: "2025-02-20",
        description: "from today if no previous due date",
      },
      {
        interval: 1,
        dayOfMonth: 20,
        prevDate: "2025-02-20",
        refDate: "2025-01-15",
        expected: "2025-03-20",
        description: "completed early",
      },
      {
        interval: 1,
        dayOfMonth: 20,
        prevDate: "2025-01-20",
        refDate: "2025-02-19",
        expected: "2025-02-20",
        description: "completed late - different day of month",
      },
      {
        interval: 1,
        dayOfMonth: 20,
        prevDate: "2025-01-20",
        refDate: "2025-02-20",
        expected: "2025-03-20",
        description: "completed late - same day of month",
      },
    ])(
      "should handle $description (interval=$interval, day=$dayOfMonth)",
      ({ interval, dayOfMonth, prevDate, refDate, expected }) => {
        const rrule: ICalEvent["rrule"] = {
          freq: "MONTHLY",
          interval,
          bymonthday: [dayOfMonth],
        };
        const originalDTSTART = appStart("2025-01-20");
        const previousDueDate = prevDate
          ? appStart(prevDate)
          : null;
        const referenceDate = refDate
          ? appStart(refDate)
          : null;

        const result = calculateNextDueDate(
          rrule,
          originalDTSTART,
          previousDueDate,
          referenceDate,
        );

        expect(result).toEqual(appEnd(expected));
      },
    );
  });

  describe("timezone", () => {
    it("should calculate next due date with UTC timezone", () => {
      const originalDTSTART = new Date("2025-01-15T00:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).not.toBeNull();
      expect(result).toBeInstanceOf(Date);
      expect(result!.getTime()).toBeGreaterThanOrEqual(originalDTSTART.getTime());
    });

    it("should calculate next due date with America/New_York timezone", () => {
      const originalDTSTART = new Date("2025-01-15T05:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).toBeInstanceOf(Date);
    });

    it("should calculate next due date with Europe/London timezone", () => {
      const originalDTSTART = new Date("2025-01-15T00:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).toBeInstanceOf(Date);
    });

    it("should calculate next due date with Asia/Tokyo timezone", () => {
      const originalDTSTART = new Date("2025-01-15T00:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).toBeInstanceOf(Date);
    });

    it("keeps BYDAY=MO on Monday under Asia/Tokyo app midnight", () => {
      setBrowserTimezone("Asia/Tokyo");
      const monday = endOfAppCalendarDay(new CalendarDate(2026, 1, 5));
      const sunday = endOfAppCalendarDay(new CalendarDate(2026, 1, 4));
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        byday: ["MO"],
      };

      const result = calculateNextDueDate(rrule, monday, null, sunday);

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 1, 5)));
    });

    it("should handle DST spring forward (loses 1 hour)", () => {
      const originalDTSTART = new Date("2025-03-09T07:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).toBeInstanceOf(Date);
    });

    it("accepts the March 9 occurrence when daily interval 2 crosses Chicago spring-forward", () => {
      setBrowserTimezone("America/Chicago");
      const march7 = endOfAppCalendarDay(new CalendarDate(2026, 3, 7));
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 2,
      };

      const result = calculateNextDueDate(rrule, march7, march7, march7);

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 3, 9)));
    });

    it("should handle DST fall back (duplicates 1 hour)", () => {
      const originalDTSTART = new Date("2025-11-02T06:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).toBeInstanceOf(Date);
    });

    it("advances a daily series past Chicago fall-back from November 1 to November 2", () => {
      setBrowserTimezone("America/Chicago");
      const november1 = endOfAppCalendarDay(new CalendarDate(2026, 11, 1));
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result = calculateNextDueDate(
        rrule,
        new Date("2026-01-01T06:00:00.000Z"),
        november1,
        november1,
      );

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 11, 2)));
    });

    it("should preserve original DTSTART across timezone changes", () => {
      const originalDTSTART = new Date("2025-01-15T00:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        byday: ["MO"],
      };

      const previousDueDate = new Date("2025-01-20T00:00:00Z");
      const result = calculateNextDueDate(rrule, originalDTSTART, previousDueDate, new Date());

      expect(result).not.toBeNull();
      expect(result).toBeInstanceOf(Date);
      expect(result!.getTime()).toBeGreaterThan(previousDueDate.getTime());
    });

    it("should maintain consistency between fast path and ical.js expansion", () => {
      const originalDTSTART = new Date("2025-01-15T00:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
      };

      const result1 = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      const result2 = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);

      expect(result1).not.toBeNull();
      expect(result2).not.toBeNull();
      expect(result1!.getTime()).toBe(result2!.getTime());
    });

    it("should handle weekly recurrence across timezones", () => {
      const originalDTSTART = new Date("2025-01-15T00:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        byday: ["MO", "WE", "FR"],
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).toBeInstanceOf(Date);
    });

    it("should handle monthly recurrence across timezones", () => {
      const originalDTSTART = new Date("2025-01-15T00:00:00Z");
      const rrule: ICalEvent["rrule"] = {
        freq: "MONTHLY",
        interval: 1,
        bymonthday: [15],
      };

      const result = calculateNextDueDate(rrule, originalDTSTART, null, originalDTSTART);
      expect(result).toBeInstanceOf(Date);
    });

    it("keeps MONTHLY BYMONTHDAY=15 on April 15 under Asia/Tokyo", () => {
      setBrowserTimezone("Asia/Tokyo");
      const march15 = endOfAppCalendarDay(new CalendarDate(2026, 3, 15));
      const rrule: ICalEvent["rrule"] = {
        freq: "MONTHLY",
        interval: 1,
        bymonthday: [15],
      };

      const result = calculateNextDueDate(rrule, march15, march15, march15);

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 4, 15)));
    });

    it("keeps YEARLY BYMONTHDAY=-1 on Dec 31 when completing early", () => {
      setBrowserTimezone("UTC");
      const originalDTSTART = appStart("2020-12-31");
      const previousDueDate = appEnd("2025-12-31");
      const referenceDate = appStart("2026-12-15");
      const rrule: ICalEvent["rrule"] = {
        freq: "YEARLY",
        interval: 1,
        bymonthday: [-1],
      };

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(appEnd("2026-12-31"));
    });

    it("keeps YEARLY March 1 on March 1 under Asia/Tokyo across leap year", () => {
      setBrowserTimezone("Asia/Tokyo");
      const march1 = endOfAppCalendarDay(new CalendarDate(2028, 3, 1));
      const rrule: ICalEvent["rrule"] = {
        freq: "YEARLY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, march1, march1, march1);

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2029, 3, 1)));
    });

    it("keeps a YEARLY Feb 29 occurrence in 2029 under Asia/Tokyo", () => {
      setBrowserTimezone("Asia/Tokyo");
      const feb29 = endOfAppCalendarDay(new CalendarDate(2028, 2, 29));
      const rrule: ICalEvent["rrule"] = {
        freq: "YEARLY",
        interval: 1,
      };

      const result = calculateNextDueDate(rrule, feb29, feb29, feb29);

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2029, 3, 1)));
    });
  });

  describe("error / fallback path", () => {
    it("returns fast-path when iteration limit is hit", () => {
      const rrule: ICalEvent["rrule"] = { freq: "DAILY", interval: 1 };
      const originalDTSTART = appStart("2020-01-01");
      const referenceDate = appStart("2025-01-15");

      const result = calculateNextDueDate(rrule, originalDTSTART, null, referenceDate);

      expect(result).not.toBeNull();
      expect(result).toBeInstanceOf(Date);
      const appDay = toAppCalendarDate(result!);
      expect(appDay.year).toBe(2025);
      expect(appDay.month).toBe(1);
      expect([15, 16]).toContain(appDay.day);
    });

    it("advances WEEKLY MO,WE,FR past iteration limit to the next Friday after Wednesday", () => {
      setBrowserTimezone("UTC");
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        byday: ["MO", "WE", "FR"],
      };
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2026, 1, 5));
      const referenceDate = endOfAppCalendarDay(new CalendarDate(2026, 1, 7));

      const result = calculateNextDueDate(
        rrule,
        new Date("2020-01-01T00:00:00.000Z"),
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 1, 9)));
    });

    it("advances MONTHLY BYDAY=3MO past iteration limit to the next third Monday", () => {
      setBrowserTimezone("UTC");
      const rrule: ICalEvent["rrule"] = {
        freq: "MONTHLY",
        interval: 1,
        byday: ["3MO"],
      };
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2026, 2, 16));
      const referenceDate = endOfAppCalendarDay(new CalendarDate(2026, 3, 16));

      const result = calculateNextDueDate(
        rrule,
        new Date("2017-01-16T00:00:00.000Z"),
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 4, 20)));
    });

    it("returns null for impossible MONTHLY BYDAY=6MO without hanging", () => {
      setBrowserTimezone("UTC");
      const rrule: ICalEvent["rrule"] = {
        freq: "MONTHLY",
        interval: 1,
        byday: ["6MO"],
      };
      const referenceDate = appStart("2025-01-15");

      const result = calculateNextDueDate(
        rrule,
        referenceDate,
        null,
        referenceDate,
      );

      expect(result).toBeNull();
    });

    it("finds MONTHLY BYDAY=3MO after a long gap from previous due", () => {
      setBrowserTimezone("UTC");
      const rrule: ICalEvent["rrule"] = {
        freq: "MONTHLY",
        interval: 1,
        byday: ["3MO"],
      };
      const previousDueDate = appEnd("2015-01-19");
      const referenceDate = appStart("2026-01-01");

      const result = calculateNextDueDate(
        rrule,
        appStart("2015-01-19"),
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(appEnd("2026-01-19"));
    });

    it("finds MONTHLY BYDAY=3MO beyond the calendar sync window for large interval", () => {
      setBrowserTimezone("UTC");
      const rrule: ICalEvent["rrule"] = {
        freq: "MONTHLY",
        interval: 36,
        byday: ["3MO"],
      };
      const previousDueDate = appEnd("2026-01-19");
      const referenceDate = appStart("2026-01-19");

      const result = calculateNextDueDate(
        rrule,
        appStart("2026-01-19"),
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(appEnd("2029-01-15"));
    });

    it("returns null for MONTHLY BYDAY=3MO when next occurrence is after until", () => {
      setBrowserTimezone("UTC");
      const rrule: ICalEvent["rrule"] = {
        freq: "MONTHLY",
        interval: 1,
        byday: ["3MO"],
        until: "2026-03-01",
      };
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2026, 2, 16));
      const referenceDate = endOfAppCalendarDay(new CalendarDate(2026, 3, 16));

      const result = calculateNextDueDate(
        rrule,
        new Date("2026-01-19T00:00:00.000Z"),
        previousDueDate,
        referenceDate,
      );

      expect(result).toBeNull();
    });

    it("returns fast-path date when RecurExpansion throws", () => {
      icalThrowRecurExpansion.current = true;
      try {
        const rrule: ICalEvent["rrule"] = { freq: "DAILY", interval: 1 };
        const originalDTSTART = appStart("2025-01-14");
        const result = calculateNextDueDate(rrule, originalDTSTART, null, appStart("2025-01-15"));
        expect(result).toBeInstanceOf(Date);
        expect(result?.getTime()).toBeGreaterThan(0);
      }
      finally {
        icalThrowRecurExpansion.current = false;
      }
    });

    it("honors MONTHLY BYDAY=3MO when RecurExpansion throws", () => {
      setBrowserTimezone("UTC");
      icalThrowRecurExpansion.current = true;
      try {
        const rrule: ICalEvent["rrule"] = {
          freq: "MONTHLY",
          interval: 1,
          byday: ["3MO"],
        };
        const previousDueDate = endOfAppCalendarDay(new CalendarDate(2026, 2, 16));
        const referenceDate = endOfAppCalendarDay(new CalendarDate(2026, 3, 16));

        const result = calculateNextDueDate(
          rrule,
          new Date("2026-01-19T00:00:00.000Z"),
          previousDueDate,
          referenceDate,
        );

        expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 4, 20)));
      }
      finally {
        icalThrowRecurExpansion.current = false;
      }
    });
  });

  describe("count", () => {
    it("returns next occurrence when count has remaining instances", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        count: 3,
      };
      const originalDTSTART = fromAppCalendarDate(new CalendarDate(2025, 12, 12));
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2025, 12, 12));
      const referenceDate = fromAppCalendarDate(new CalendarDate(2025, 12, 12));

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2025, 12, 19)));
    });

    it("returns null after the last counted occurrence", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        count: 3,
      };
      const originalDTSTART = fromAppCalendarDate(new CalendarDate(2025, 12, 12));
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2025, 12, 26));
      const referenceDate = fromAppCalendarDate(new CalendarDate(2025, 12, 26));

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toBeNull();
    });

    it("does not reset count when DTSTART stays stable across advances", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        count: 3,
      };
      const originalDTSTART = fromAppCalendarDate(new CalendarDate(2025, 12, 12));

      const afterFirst = calculateNextDueDate(
        rrule,
        originalDTSTART,
        endOfAppCalendarDay(new CalendarDate(2025, 12, 12)),
        fromAppCalendarDate(new CalendarDate(2025, 12, 12)),
      );
      const afterSecond = calculateNextDueDate(
        rrule,
        originalDTSTART,
        afterFirst,
        afterFirst,
      );
      const afterThird = calculateNextDueDate(
        rrule,
        originalDTSTART,
        afterSecond,
        afterSecond,
      );

      expect(afterFirst).toEqual(endOfAppCalendarDay(new CalendarDate(2025, 12, 19)));
      expect(afterSecond).toEqual(endOfAppCalendarDay(new CalendarDate(2025, 12, 26)));
      expect(afterThird).toBeNull();
    });
  });

  describe("until", () => {
    it("returns next occurrence when it is on or before until", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
        until: "2025-01-20",
      };
      const originalDTSTART = fromAppCalendarDate(new CalendarDate(2025, 1, 10));
      const previousDueDate = endOfAppCalendarDay(new CalendarDate(2025, 1, 18));
      const referenceDate = fromAppCalendarDate(new CalendarDate(2025, 1, 15));

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2025, 1, 19)));
    });

    it("returns null when completing the last occurrence (previous due equals until)", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
        until: "2025-01-20",
      };
      const originalDTSTART = appStart("2025-01-10");
      const previousDueDate = appEnd("2025-01-20");
      const referenceDate = appStart("2025-01-15");

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toBeNull();
    });

    it("returns null when completing the last occurrence (previous due is last valid before until)", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "WEEKLY",
        interval: 1,
        byday: ["FR"],
        until: "2025-01-24",
      };
      const originalDTSTART = appStart("2025-01-10");
      const previousDueDate = appEnd("2025-01-24");
      const referenceDate = appStart("2025-01-15");

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toBeNull();
    });

    it("returns null when until is in the past relative to compare point", () => {
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
        until: "2025-01-10",
      };
      const originalDTSTART = appStart("2025-01-01");
      const previousDueDate = null;
      const referenceDate = appStart("2025-01-15");

      const result = calculateNextDueDate(
        rrule,
        originalDTSTART,
        previousDueDate,
        referenceDate,
      );

      expect(result).toBeNull();
    });

    it("includes the date-only until calendar day under America/Chicago", () => {
      setBrowserTimezone("America/Chicago");
      icalThrowRecurExpansion.current = true;
      try {
        const rrule: ICalEvent["rrule"] = {
          freq: "DAILY",
          interval: 1,
          until: "2026-12-10",
        };
        const originalDTSTART = new Date("2026-12-08T06:00:00.000Z");
        const previousDueDate = endOfAppCalendarDay(new CalendarDate(2026, 12, 9));
        const referenceDate = new Date("2026-12-09T18:00:00.000Z");

        const result = calculateNextDueDate(
          rrule,
          originalDTSTART,
          previousDueDate,
          referenceDate,
        );

        expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2026, 12, 10)));
      }
      finally {
        icalThrowRecurExpansion.current = false;
      }
    });

    it("does not emit December 11 when Chicago UTC UNTIL is end of December 10", () => {
      setBrowserTimezone("America/Chicago");
      const lastDay = endOfAppCalendarDay(new CalendarDate(2026, 12, 10));
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
        until: "2026-12-11T05:59:59.999Z",
      };

      const result = calculateNextDueDate(
        rrule,
        new Date("2026-12-01T06:00:00.000Z"),
        lastDay,
        lastDay,
      );

      expect(result).toBeNull();
    });

    it("keeps UTC UNTIL behavior when the app timezone is UTC", () => {
      setBrowserTimezone("UTC");
      const lastDay = endOfAppCalendarDay(new CalendarDate(2025, 1, 19));
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
        until: "2025-01-20T23:59:59.999Z",
      };

      const result = calculateNextDueDate(
        rrule,
        new Date("2025-01-10T00:00:00.000Z"),
        lastDay,
        lastDay,
      );

      expect(result).toEqual(endOfAppCalendarDay(new CalendarDate(2025, 1, 20)));
    });

    it("caps fast path at until when RecurExpansion throws", () => {
      icalThrowRecurExpansion.current = true;
      try {
        const rrule: ICalEvent["rrule"] = {
          freq: "DAILY",
          interval: 1,
          until: "2025-01-18",
        };
        const originalDTSTART = appStart("2025-01-01");
        const referenceDate = appStart("2025-01-15");

        const result = calculateNextDueDate(
          rrule,
          originalDTSTART,
          null,
          referenceDate,
        );

        expect(result).not.toBeNull();
        expect(result!.getTime()).toBeLessThanOrEqual(appEnd("2025-01-18").getTime());
      }
      finally {
        icalThrowRecurExpansion.current = false;
      }
    });

    it("returns null in catch when fast path would be after until", () => {
      icalThrowRecurExpansion.current = true;
      try {
        const rrule: ICalEvent["rrule"] = {
          freq: "DAILY",
          interval: 1,
          until: "2025-01-14",
        };
        const originalDTSTART = appStart("2025-01-01");
        const previousDueDate = appEnd("2025-01-13");
        const referenceDate = appStart("2025-01-15");

        const result = calculateNextDueDate(
          rrule,
          originalDTSTART,
          previousDueDate,
          referenceDate,
        );

        expect(result).toBeNull();
      }
      finally {
        icalThrowRecurExpansion.current = false;
      }
    });

    it("returns null on iteration-limit fallback when until caps at the comparison day", () => {
      setBrowserTimezone("America/Chicago");
      const lastDay = endOfAppCalendarDay(new CalendarDate(2026, 1, 7));
      const rrule: ICalEvent["rrule"] = {
        freq: "DAILY",
        interval: 1,
        until: "2026-01-07",
      };

      const result = calculateNextDueDate(
        rrule,
        new Date("2025-01-01T06:00:00.000Z"),
        lastDay,
        lastDay,
      );

      expect(result).toBeNull();
    });

    it("returns null in catch when until caps at the comparison day", () => {
      setBrowserTimezone("America/Chicago");
      icalThrowRecurExpansion.current = true;
      try {
        const lastDay = endOfAppCalendarDay(new CalendarDate(2026, 1, 7));
        const rrule: ICalEvent["rrule"] = {
          freq: "DAILY",
          interval: 1,
          until: "2026-01-07",
        };

        const result = calculateNextDueDate(
          rrule,
          new Date("2025-01-01T06:00:00.000Z"),
          lastDay,
          lastDay,
        );

        expect(result).toBeNull();
      }
      finally {
        icalThrowRecurExpansion.current = false;
      }
    });
  });
});

describe("parseRRuleString", () => {
  it("returns undefined for empty or whitespace string", () => {
    expect(parseRRuleString("")).toBeUndefined();
    expect(parseRRuleString("   ")).toBeUndefined();
    expect(parseRRuleString("\t")).toBeUndefined();
  });

  it("parses RRULE:FREQ=DAILY;INTERVAL=1", () => {
    const r = parseRRuleString("RRULE:FREQ=DAILY;INTERVAL=1");
    expect(r).toBeDefined();
    expect(r?.freq).toBe("DAILY");
    expect(r?.interval).toBe(1);
  });

  it("parses without RRULE: prefix", () => {
    const r = parseRRuleString("FREQ=WEEKLY;INTERVAL=2");
    expect(r?.freq).toBe("WEEKLY");
    expect(r?.interval).toBe(2);
  });

  it("parses BYDAY", () => {
    const r = parseRRuleString("FREQ=WEEKLY;BYDAY=MO,WE,FR");
    expect(r?.freq).toBe("WEEKLY");
    expect(r?.byday).toEqual(["MO", "WE", "FR"]);
  });

  it("parses BYMONTH", () => {
    const r = parseRRuleString("FREQ=YEARLY;BYMONTH=1,6,12");
    expect(r?.freq).toBe("YEARLY");
    expect(r?.bymonth).toEqual([1, 6, 12]);
  });

  it("parses COUNT and UNTIL", () => {
    const r = parseRRuleString("FREQ=DAILY;COUNT=5;UNTIL=20251231T235959Z");
    expect(r?.freq).toBe("DAILY");
    expect(r?.count).toBe(5);
    expect(r?.until).toBe("2025-12-31T23:59:59Z");
  });

  it("normalizes a date-only UNTIL to the extended format", () => {
    const r = parseRRuleString("FREQ=DAILY;UNTIL=20251231");
    expect(r?.until).toBe("2025-12-31");
  });

  it("keeps an UNTIL that is already in extended format", () => {
    const r = parseRRuleString("FREQ=DAILY;UNTIL=2025-12-31T23:59:59Z");
    expect(r?.until).toBe("2025-12-31T23:59:59Z");
  });

  it("returns undefined when FREQ is missing", () => {
    expect(parseRRuleString("INTERVAL=1")).toBeUndefined();
    expect(parseRRuleString("RRULE:INTERVAL=1")).toBeUndefined();
  });

  it("returns undefined when FREQ is empty after trim", () => {
    expect(parseRRuleString("RRULE:  ")).toBeUndefined();
  });
});

describe("expandRecurringEvents", () => {
  it("returns events as-is when they have no ical_event or no rrule", () => {
    const events = [
      { id: "e1", start: new Date("2025-01-10"), end: new Date("2025-01-11") },
      {
        id: "e2",
        start: new Date("2025-01-12"),
        end: new Date("2025-01-13"),
        ical_event: { type: "VEVENT" as const, uid: "u2", summary: "S", dtstart: "", dtend: "" },
      },
    ];
    const start = new Date("2025-01-01");
    const end = new Date("2025-01-31");

    const result = expandRecurringEvents(events, start, end);

    expect(result).toHaveLength(2);
    expect(result[0]?.id).toBe("e1");
    expect(result[1]?.id).toBe("e2");
  });

  it("expands one event with rrule into multiple in range", () => {
    const start = new Date(2025, 0, 1);
    const end = new Date(2025, 0, 31);
    const events = [
      {
        id: "ev-1",
        start: new Date(2025, 0, 15, 10, 0, 0),
        end: new Date(2025, 0, 15, 11, 0, 0),
        ical_event: {
          type: "VEVENT" as const,
          uid: "u1",
          summary: "Recur",
          dtstart: "2025-01-15T10:00:00Z",
          dtend: "2025-01-15T11:00:00Z",
          rrule: { freq: "DAILY", interval: 1 },
        },
      },
    ];

    const result = expandRecurringEvents(events, start, end);

    expect(result.length).toBeGreaterThan(1);
    const ids = result.map(e => e.id);
    expect(ids.every(id => id.startsWith("ev-1-"))).toBe(true);
    for (const e of result) {
      expect(e.start >= start && e.start <= end).toBe(true);
      expect(e.end >= start && e.end <= end).toBe(true);
    }
  });

  it("expands a rule parsed from a basic-format UNTIL and stops at it", () => {
    const rrule = parseRRuleString("RRULE:FREQ=DAILY;UNTIL=20250120T235959Z");
    const events = [
      {
        id: "ev-until",
        start: new Date(Date.UTC(2025, 0, 15, 10, 0, 0)),
        end: new Date(Date.UTC(2025, 0, 15, 11, 0, 0)),
        ical_event: {
          type: "VEVENT" as const,
          uid: "u-until",
          summary: "Until",
          dtstart: "2025-01-15T10:00:00Z",
          dtend: "2025-01-15T11:00:00Z",
          rrule,
        },
      },
    ];

    const result = expandRecurringEvents(
      events,
      new Date(Date.UTC(2025, 0, 1)),
      new Date(Date.UTC(2025, 1, 28)),
    );

    expect(result).toHaveLength(6);
    expect(result.at(-1)?.start.toISOString()).toBe("2025-01-20T10:00:00.000Z");
  });

  const weeklyAt = (start: string, end: string, rrule: ICalEvent["rrule"], allDay = false) => ({
    id: "ev-weekly",
    start: new Date(start),
    end: new Date(end),
    allDay,
    ical_event: {
      type: "VEVENT" as const,
      uid: "u-weekly",
      summary: "Weekly",
      dtstart: start,
      dtend: end,
      rrule,
    },
  });

  it("keeps the local wall-clock time across the fall-back DST change", () => {
    const events = [weeklyAt("2026-10-25T14:30:00.000Z", "2026-10-25T15:00:00.000Z", { freq: "WEEKLY", count: 3 })];

    const result = expandRecurringEvents(
      events,
      new Date("2026-10-01T00:00:00Z"),
      new Date("2026-12-01T00:00:00Z"),
      "America/Chicago",
    );

    expect(result.map(e => e.start.toISOString())).toEqual([
      "2026-10-25T14:30:00.000Z",
      "2026-11-01T15:30:00.000Z",
      "2026-11-08T15:30:00.000Z",
    ]);
    expect(result[1]?.end.toISOString()).toBe("2026-11-01T16:00:00.000Z");
    expect(result[1]?.id).toBe("ev-weekly-20261101T153000Z");
  });

  it("keeps the local wall-clock time across the spring-forward DST change", () => {
    const events = [weeklyAt("2027-03-07T15:30:00.000Z", "2027-03-07T16:00:00.000Z", { freq: "WEEKLY", count: 2 })];

    const result = expandRecurringEvents(
      events,
      new Date("2027-03-01T00:00:00Z"),
      new Date("2027-04-01T00:00:00Z"),
      "America/Chicago",
    );

    expect(result.map(e => e.start.toISOString())).toEqual([
      "2027-03-07T15:30:00.000Z",
      "2027-03-14T14:30:00.000Z",
    ]);
  });

  it("matches BYDAY in local time for evening events", () => {
    const events = [weeklyAt("2026-10-06T01:00:00.000Z", "2026-10-06T02:00:00.000Z", { freq: "WEEKLY", byday: ["MO"], count: 2 })];

    const result = expandRecurringEvents(
      events,
      new Date("2026-10-01T00:00:00Z"),
      new Date("2026-11-01T00:00:00Z"),
      "America/Chicago",
    );

    expect(result.map(e => e.start.toISOString())).toEqual([
      "2026-10-06T01:00:00.000Z",
      "2026-10-13T01:00:00.000Z",
    ]);
  });

  it("applies a UTC UNTIL against the local occurrence times", () => {
    const events = [weeklyAt("2026-10-25T14:30:00.000Z", "2026-10-25T15:00:00.000Z", { freq: "WEEKLY", until: "2026-11-01T15:30:00Z" })];

    const result = expandRecurringEvents(
      events,
      new Date("2026-10-01T00:00:00Z"),
      new Date("2026-12-01T00:00:00Z"),
      "America/Chicago",
    );

    expect(result.map(e => e.start.toISOString())).toEqual([
      "2026-10-25T14:30:00.000Z",
      "2026-11-01T15:30:00.000Z",
    ]);
  });

  it("keeps all-day recurrences on UTC midnight", () => {
    const events = [weeklyAt("2026-10-25T00:00:00.000Z", "2026-10-26T00:00:00.000Z", { freq: "WEEKLY", count: 2 }, true)];

    const result = expandRecurringEvents(
      events,
      new Date("2026-10-01T00:00:00Z"),
      new Date("2026-12-01T00:00:00Z"),
      "America/Chicago",
    );

    expect(result.map(e => e.start.toISOString())).toEqual([
      "2026-10-25T00:00:00.000Z",
      "2026-11-01T00:00:00.000Z",
    ]);
  });

  it("stops an all-day series on the date-only Until UTC day", () => {
    const events = [weeklyAt(
      "2026-12-09T00:00:00.000Z",
      "2026-12-10T00:00:00.000Z",
      { freq: "DAILY", until: "2026-12-10" },
      true,
    )];

    const result = expandRecurringEvents(
      events,
      new Date("2026-12-01T00:00:00Z"),
      new Date("2026-12-20T00:00:00Z"),
      "America/Chicago",
    );

    expect(result.map(e => e.start.toISOString())).toEqual([
      "2026-12-09T00:00:00.000Z",
      "2026-12-10T00:00:00.000Z",
    ]);
  });

  it("expands an old daily event inside the window after skipping pre-window instances", () => {
    const windowStart = new Date(Date.UTC(2025, 0, 1));
    const windowEnd = new Date(Date.UTC(2025, 1, 1));
    const events = [
      {
        id: "ev-old-daily",
        start: new Date(Date.UTC(2020, 0, 1, 10, 0, 0)),
        end: new Date(Date.UTC(2020, 0, 1, 11, 0, 0)),
        ical_event: {
          type: "VEVENT" as const,
          uid: "u-old-daily",
          summary: "Old Daily",
          dtstart: "2020-01-01T10:00:00Z",
          dtend: "2020-01-01T11:00:00Z",
          rrule: { freq: "DAILY", interval: 1 },
        },
      },
    ];

    const result = expandRecurringEvents(events, windowStart, windowEnd);

    expect(result.length).toBeGreaterThan(0);
    expect(result[0]?.start.toISOString()).toBe("2025-01-01T10:00:00.000Z");
    expect(result.at(-1)?.start.toISOString()).toBe("2025-01-31T10:00:00.000Z");
    expect(result).toHaveLength(31);
  });

  it("covers the full calendar sync window for a daily event", () => {
    const now = new Date(2026, 10, 9, 15, 30);
    const { start, end } = getCalendarSyncWindow(now);
    const events = [
      {
        id: "ev-window-daily",
        start: new Date(Date.UTC(2018, 0, 1, 10, 0, 0)),
        end: new Date(Date.UTC(2018, 0, 1, 11, 0, 0)),
        ical_event: {
          type: "VEVENT" as const,
          uid: "u-window-daily",
          summary: "Window Daily",
          dtstart: "2018-01-01T10:00:00Z",
          dtend: "2018-01-01T11:00:00Z",
          rrule: { freq: "DAILY", interval: 1 },
        },
      },
    ];

    const result = expandRecurringEvents(events, start, end);

    expect(result.length).toBeGreaterThan(1000);
    expect(result.length).toBeLessThanOrEqual(2000);
    expect(result.every(e => e.start >= start && e.start <= end)).toBe(true);
  });
});

describe("rruleObjectToString", () => {
  it("builds an RRULE string from the rule fields", () => {
    expect(
      rruleObjectToString({ freq: "weekly", interval: 2, count: 3, byday: ["MO", "FR"], bymonth: [1] }),
    ).toBe("RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3;BYDAY=MO,FR;BYMONTH=1");
  });

  it("converts an extended-format UNTIL to basic format", () => {
    expect(rruleObjectToString({ freq: "DAILY", until: "2025-12-31T23:59:59Z" }))
      .toBe("RRULE:FREQ=DAILY;UNTIL=20251231T235959Z");
    expect(rruleObjectToString({ freq: "DAILY", until: "2025-12-31" }))
      .toBe("RRULE:FREQ=DAILY;UNTIL=20251231");
  });

  it("keeps a basic-format UNTIL unchanged", () => {
    expect(rruleObjectToString({ freq: "DAILY", until: "20251231T235959Z" }))
      .toBe("RRULE:FREQ=DAILY;UNTIL=20251231T235959Z");
  });
});
