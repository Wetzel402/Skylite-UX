import type { DateValue } from "@internationalized/date";

import { CalendarDate } from "@internationalized/date";
import { consola } from "consola";
import ical from "ical.js";

import type { ICalEvent } from "~/types/calendar";
import type { RecurrenceState } from "~/types/recurrence";

import { appToday, endOfAppCalendarDay, toAppCalendarDate } from "~/lib/appTimezone";

type ParseRecurrenceICalInput = {
  type: string;
  rrule?: ICalEvent["rrule"];
};

export function getDefaultDateToday(): CalendarDate {
  return appToday();
}

export function getDefaultRecurrenceUntil(
  startDate: DateValue,
  recurrenceType: "daily" | "weekly" | "monthly" | "yearly",
): CalendarDate {
  const base = new CalendarDate(startDate.year, startDate.month, startDate.day);
  switch (recurrenceType) {
    case "daily":
      return base.add({ days: 6 });
    case "weekly":
      return base.add({ weeks: 3 });
    case "monthly":
      return base.add({ months: 5 });
    case "yearly":
      return base.add({ years: 2 });
  }
}

export function useRecurrence() {
  const dayNames = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

  function parseRecurrenceFromICal(
    icalData: ParseRecurrenceICalInput | null,
    state: RecurrenceState,
    allDay = false,
  ): void {
    if (!icalData || icalData.type !== "VEVENT") {
      resetRecurrenceFields(state);
      return;
    }

    try {
      const rrule = icalData.rrule;
      if (rrule) {
        state.isRecurring.value = true;

        const freq = rrule.freq?.toLowerCase();
        if (freq && ["daily", "weekly", "monthly", "yearly"].includes(freq)) {
          state.recurrenceType.value = freq as
          | "daily"
          | "weekly"
          | "monthly"
          | "yearly";
        }

        state.recurrenceInterval.value = rrule.interval || 1;

        if (state.recurrenceType.value === "weekly" && rrule.byday) {
          state.recurrenceDays.value = rrule.byday
            .map((day: string) => dayNames.indexOf(day))
            .filter((day: number) => day !== -1);
        }

        if (state.recurrenceType.value === "monthly" && rrule.byday) {
          const bydayStr = Array.isArray(rrule.byday)
            ? rrule.byday[0]
            : rrule.byday;
          if (bydayStr) {
            const weekMatch = bydayStr.match(/^(-?\d+)([A-Z]{2})$/);
            if (weekMatch) {
              const week = Number.parseInt(weekMatch[1] || "1", 10);
              const dayCode = weekMatch[2] || "SU";
              const dayIndex = dayNames.indexOf(dayCode);

              if (dayIndex !== -1) {
                state.recurrenceMonthlyType.value = "weekday";
                state.recurrenceMonthlyWeekday.value = { week, day: dayIndex };
              }
            }
          }
        }

        if (
          state.recurrenceType.value === "yearly"
          && rrule.byday
          && rrule.bymonth
        ) {
          const bydayStr = Array.isArray(rrule.byday)
            ? rrule.byday[0]
            : rrule.byday;
          if (bydayStr) {
            const weekMatch = bydayStr.match(/^(-?\d+)([A-Z]{2})$/);
            if (weekMatch) {
              const week = Number.parseInt(weekMatch[1] || "1", 10);
              const dayCode = weekMatch[2] || "SU";
              const dayIndex = dayNames.indexOf(dayCode);

              if (dayIndex !== -1) {
                state.recurrenceYearlyType.value = "weekday";
                const month = Array.isArray(rrule.bymonth)
                  ? (rrule.bymonth[0] || 1) - 1
                  : (rrule.bymonth || 1) - 1;
                state.recurrenceYearlyWeekday.value = {
                  week,
                  day: dayIndex,
                  month,
                };
              }
            }
          }
        }

        if (rrule.count) {
          state.recurrenceEndType.value = "count";
          state.recurrenceCount.value = rrule.count;
        }
        else if (rrule.until) {
          state.recurrenceEndType.value = "until";
          const untilICal = ical.Time.fromString(rrule.until, undefined);
          if (untilICal) {
            const isUtcMidnight = !untilICal.isDate
              && untilICal.hour === 0
              && untilICal.minute === 0
              && untilICal.second === 0;
            state.recurrenceUntil.value = untilICal.isDate || (allDay && isUtcMidnight)
              ? new CalendarDate(untilICal.year, untilICal.month, untilICal.day)
              : toAppCalendarDate(untilICal.toJSDate());
          }
        }
        else {
          state.recurrenceEndType.value = "never";
        }
      }
      else {
        resetRecurrenceFields(state);
      }
    }
    catch (err) {
      consola.error("Error parsing iCal event:", err);
      resetRecurrenceFields(state);
    }
  }

  function generateRecurrenceRule(
    state: RecurrenceState,
    _start: Date,
    allDay = false,
  ): ICalEvent["rrule"] | undefined {
    if (!state.isRecurring.value) {
      return undefined;
    }

    const rruleObj: ICalEvent["rrule"] = {
      freq: state.recurrenceType.value.toUpperCase(),
      ...(state.recurrenceInterval.value > 1 && {
        interval: state.recurrenceInterval.value,
      }),
    };

    if (
      state.recurrenceType.value === "weekly"
      && state.recurrenceDays.value.length > 0
    ) {
      rruleObj.byday = state.recurrenceDays.value
        .map(day => dayNames[day] || "SU")
        .filter((day): day is string => Boolean(day));
    }

    if (
      state.recurrenceType.value === "monthly"
      && state.recurrenceMonthlyType.value === "weekday"
    ) {
      const week = state.recurrenceMonthlyWeekday.value.week;
      const day = dayNames[state.recurrenceMonthlyWeekday.value.day];
      rruleObj.byday = [`${week}${day}`];
    }

    if (
      state.recurrenceType.value === "yearly"
      && state.recurrenceYearlyType.value === "weekday"
    ) {
      const week = state.recurrenceYearlyWeekday.value.week;
      const day = dayNames[state.recurrenceYearlyWeekday.value.day];
      const month = state.recurrenceYearlyWeekday.value.month + 1;
      rruleObj.byday = [`${week}${day}`];
      rruleObj.bymonth = [month];
    }

    if (state.recurrenceEndType.value === "count") {
      rruleObj.count = state.recurrenceCount.value;
    }
    else if (
      state.recurrenceEndType.value === "until"
      && state.recurrenceUntil.value
    ) {
      const until = state.recurrenceUntil.value;
      if (allDay) {
        const untilICal = ical.Time.fromData({
          year: until.year,
          month: until.month,
          day: until.day,
          isDate: true,
        });
        rruleObj.until = untilICal.toString();
      }
      else {
        const endOfDay = endOfAppCalendarDay(new CalendarDate(
          until.year,
          until.month,
          until.day,
        ));
        const untilICal = ical.Time.fromJSDate(endOfDay, true);
        rruleObj.until = untilICal.toString();
      }
    }

    return rruleObj;
  }

  function resetRecurrenceFields(state: RecurrenceState): void {
    state.isRecurring.value = false;
    state.recurrenceType.value = "weekly";
    state.recurrenceInterval.value = 1;
    state.recurrenceEndType.value = "never";
    state.recurrenceCount.value = 10;
    state.recurrenceUntil.value = getDefaultDateToday();
    state.recurrenceDays.value = [];
    state.recurrenceMonthlyType.value = "day";
    state.recurrenceMonthlyWeekday.value = { week: 1, day: 1 };
    state.recurrenceYearlyType.value = "day";
    state.recurrenceYearlyWeekday.value = { week: 1, day: 1, month: 0 };
  }

  function adjustStartDateForRecurrenceDays(
    start: Date,
    recurrenceDays: number[],
  ): Date {
    if (recurrenceDays.length === 0) {
      return start;
    }

    const startDay = start.getUTCDay();
    const sortedDays = [...recurrenceDays].sort((a, b) => {
      const relativeA = a >= startDay ? a - startDay : 7 - startDay + a;
      const relativeB = b >= startDay ? b - startDay : 7 - startDay + b;
      return relativeA - relativeB;
    });

    const firstDay = sortedDays[0] ?? startDay;
    if (startDay !== firstDay) {
      const daysToAdd
        = firstDay >= startDay ? firstDay - startDay : 7 - startDay + firstDay;

      return new Date(start.getTime() + daysToAdd * 24 * 60 * 60 * 1000);
    }

    return start;
  }

  return {
    parseRecurrenceFromICal,
    generateRecurrenceRule,
    resetRecurrenceFields,
    adjustStartDateForRecurrenceDays,
  };
}
