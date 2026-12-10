import type { ZonedDateTime } from "@internationalized/date";

import {
  CalendarDate,
  endOfMonth as endOfCalendarMonth,
  endOfWeek as endOfCalendarWeek,
  fromDate,
  parseDate,
  startOfMonth as startOfCalendarMonth,
  startOfWeek as startOfCalendarWeek,
  toCalendarDate,
} from "@internationalized/date";
import { consola } from "consola";
import {
  addDays,
  addMonths,
  addWeeks,
  isSameMonth,
} from "date-fns";

import type {
  CalendarEvent,
  CalendarView,
  PlaceholderEvent,
  SourceCalendar,
} from "~/types/calendar";
import type { Integration } from "~/types/database";
import type { CalendarConfig } from "~/types/integrations";

import { useStableDate } from "~/composables/useStableDate";
import { useSyncManager } from "~/composables/useSyncManager";
import { getBaseCalendarEventId } from "~/types/calendar";
import {
  DEFAULT_LOCAL_EVENT_COLOR,
  getBrowserTimezone,
  isTimezoneRegistered,
} from "~/types/global";
import { getIntegrationCapabilities } from "~/types/integrations";

const VIEW_SHORTCUTS: Record<string, CalendarView> = {
  m: "month",
  w: "week",
  d: "day",
  a: "agenda",
};

function normalizeMergeText(value?: string | null) {
  return (value ?? "").trim().toLowerCase();
}

export function useCalendar() {
  const { data: nativeEvents }
    = useNuxtData<CalendarEvent[]>("calendar-events");

  const { integrations, getIntegrationLabel, getIntegrationsByType } = useIntegrations();
  const { users } = useUsers();

  const { getCachedIntegrationData } = useSyncManager();

  const { getStableDate, parseStableDate, tryParseStableDate, stableDate } = useStableDate();

  function getSafeTimezone(): string {
    if (isTimezoneRegistered()) {
      const registeredTimezone = getBrowserTimezone();
      if (registeredTimezone) {
        return registeredTimezone;
      }
    }

    return "UTC";
  }

  function toZoned(date: Date): ZonedDateTime {
    try {
      return fromDate(date, getSafeTimezone());
    }
    catch (error) {
      consola.debug("Use Calendar: timezone conversion failed, using UTC:", error);
      return fromDate(date, "UTC");
    }
  }

  function formatLocalDateKey(date: Date) {
    return toCalendarDate(toZoned(date)).toString();
  }

  function parseLocalDateKey(value: string) {
    try {
      return appDayToDate(parseDate(value));
    }
    catch {
      return null;
    }
  }

  function utcCalendarDate(date: Date) {
    return new CalendarDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }

  function isSameLocalDay(
    a: Date,
    b: Date,
    isAllDay: boolean = false,
  ): boolean {
    if (isAllDay) {
      return toCalendarDate(toZoned(a)).compare(utcCalendarDate(b)) === 0;
    }
    return toCalendarDate(toZoned(a)).compare(toCalendarDate(toZoned(b))) === 0;
  }

  function isLocalDayInRange(
    day: Date,
    start: Date,
    end: Date,
    isAllDay: boolean = false,
  ): boolean {
    if (isAllDay) {
      const localDay = toCalendarDate(toZoned(day));
      return localDay.compare(utcCalendarDate(start)) >= 0
        && localDay.compare(utcCalendarDate(end)) < 0;
    }
    const localDay = toCalendarDate(toZoned(day));
    return (
      localDay.compare(toCalendarDate(toZoned(start))) >= 0
      && localDay.compare(toCalendarDate(toZoned(end))) <= 0
    );
  }

  function appDayToDate(day: CalendarDate) {
    return day.toDate(getSafeTimezone());
  }

  function getLocalWeekDays(startDate: Date): Date[] {
    const start = toCalendarDate(toZoned(startDate));
    return Array.from({ length: 7 }, (_, i) => appDayToDate(start.add({ days: i })));
  }

  function getLocalMonthWeeks(date: Date): Date[][] {
    const localDate = toCalendarDate(toZoned(date));
    const firstDayOfMonth = startOfCalendarMonth(localDate);
    const lastDayOfMonth = endOfCalendarMonth(localDate);
    const rangeStart = startOfCalendarWeek(firstDayOfMonth, "en-US");
    const rangeEnd = endOfCalendarWeek(lastDayOfMonth, "en-US");

    const weeks: Date[][] = [];
    let weekStart = rangeStart;
    while (weekStart.compare(rangeEnd) <= 0) {
      weeks.push(
        Array.from({ length: 7 }, (_, i) => appDayToDate(weekStart.add({ days: i }))),
      );
      weekStart = weekStart.add({ days: 7 });
    }

    return weeks;
  }

  function getLocalAgendaDays(date: Date): Date[] {
    const localDate = toCalendarDate(toZoned(date));
    const days: Date[] = [];
    for (let i = -15; i < 15; i++) {
      days.push(appDayToDate(localDate.add({ days: i })));
    }
    return days;
  }

  function getViewRange(date: Date, view: CalendarView): { start: Date; end: Date } {
    const localDate = toCalendarDate(toZoned(date));
    switch (view) {
      case "week": {
        const start = startOfCalendarWeek(localDate, "en-US");
        return {
          start: appDayToDate(start),
          end: appDayToDate(start.add({ days: 14 })),
        };
      }
      case "agenda":
        return {
          start: appDayToDate(localDate.add({ days: -15 })),
          end: appDayToDate(localDate.add({ days: 15 })),
        };
      default:
        return {
          start: appDayToDate(startOfCalendarMonth(localDate).add({ days: -7 })),
          end: appDayToDate(endOfCalendarMonth(localDate).add({ days: 7 })),
        };
    }
  }

  function shiftDateByView(date: Date, view: CalendarView, direction: 1 | -1): Date {
    switch (view) {
      case "month":
        return addMonths(date, direction);
      case "week":
        return addWeeks(date, direction);
      case "day":
        return addDays(date, direction);
      case "agenda":
        return addDays(date, direction * 30);
    }
  }

  function getLocalTimeFromUTC(utcDate: Date): Date {
    const local = toZoned(utcDate);
    return new Date(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    );
  }

  function getEventStartTimeForInput(event: CalendarEvent): string {
    const start = parseStableDate(event.start);
    const localStart = getLocalTimeFromUTC(start);
    const hours = localStart.getHours().toString().padStart(2, "0");
    const minutes = localStart.getMinutes().toString().padStart(2, "0");
    return `${hours}:${minutes}`;
  }

  function getEventEndTimeForInput(event: CalendarEvent): string {
    const end = parseStableDate(event.end);
    const localEnd = getLocalTimeFromUTC(end);
    const hours = localEnd.getHours().toString().padStart(2, "0");
    const minutes = localEnd.getMinutes().toString().padStart(2, "0");

    return `${hours}:${minutes}`;
  }

  function mapSourceCalendars(
    integration: Integration,
    event: CalendarEvent,
    eventColorParam?: string,
    userColorParam?: string,
  ): SourceCalendar[] {
    const capabilities = getIntegrationCapabilities(integration.service, ["calendar"]);
    const hasEditEvents = capabilities.includes("edit_events");
    const supportsSelectCalendars = capabilities.includes("select_calendars");
    const calendars = Array.isArray(integration.settings?.calendars)
      ? (integration.settings?.calendars as CalendarConfig[])
      : [];

    let eventColor: string;
    let userColor = userColorParam;

    if (supportsSelectCalendars && calendars.length > 0 && event.calendarId) {
      const calendarConfig = calendars.find(c => c.id === event.calendarId);
      eventColor = eventColorParam || calendarConfig?.eventColor || "#06b6d4";

      if (userColor === undefined && calendarConfig?.user) {
        const userIds = calendarConfig.user;
        if (Array.isArray(userIds) && userIds.length > 0) {
          const user = users.value?.find(
            u =>
              userIds.includes(u.id)
              && u.color !== null
              && u.color !== undefined,
          );
          userColor = user?.color || undefined;
        }
      }

      if (calendarConfig) {
        const accessRole
          = hasEditEvents && calendarConfig.accessRole === "write"
            ? "write"
            : "read";
        return [
          {
            integrationId: integration.id,
            integrationName: integration.name || integration.service,
            calendarId: calendarConfig.id,
            calendarName: calendarConfig.name,
            accessRole,
            canEdit: accessRole === "write",
            eventColor,
            userColor,
            eventId: event.id,
          },
        ];
      }

      return [
        {
          integrationId: integration.id,
          integrationName: integration.name || integration.service,
          calendarId: event.calendarId || integration.id,
          calendarName: event.calendarId,
          accessRole: "read",
          canEdit: false,
          eventColor,
          userColor,
          eventId: event.id,
        },
      ];
    }

    eventColor
      = eventColorParam
        || (integration.settings?.eventColor as string)
        || "#06b6d4";

    if (userColor === undefined) {
      const userIds = integration.settings?.user as string[] | undefined;
      if (Array.isArray(userIds) && userIds.length > 0) {
        const user = users.value?.find(
          u =>
            userIds.includes(u.id) && u.color !== null && u.color !== undefined,
        );
        userColor = user?.color || undefined;
      }
    }

    const accessRole = hasEditEvents ? "write" : "read";
    return [
      {
        integrationId: integration.id,
        integrationName: integration.name || integration.service,
        calendarId: event.calendarId || integration.id,
        calendarName: event.calendarId,
        accessRole,
        canEdit: hasEditEvents,
        eventColor,
        userColor,
        eventId: event.id,
      },
    ];
  }

  function mapLocalEventSourceCalendar(event: CalendarEvent): SourceCalendar[] {
    const userColors = event.users
      ? [
          ...new Set(
            event.users
              .map(u => u.color)
              .filter((c): c is string => c !== null && c !== undefined),
          ),
        ]
      : [];

    return [
      {
        integrationId: "",
        integrationName: "Local Calendar",
        calendarId: "local",
        calendarName: "Local Calendar",
        accessRole: "write",
        canEdit: true,
        eventId: getBaseCalendarEventId(event.id),
        eventColor: DEFAULT_LOCAL_EVENT_COLOR,
        userColor: userColors.length > 0 ? userColors : undefined,
      },
    ];
  }

  const allEvents = computed(() => {
    const events: CalendarEvent[] = [];

    if (nativeEvents.value) {
      const processedLocalEvents = nativeEvents.value.map(
        (event: CalendarEvent) => {
          const sourceCalendars = mapLocalEventSourceCalendar(event);

          const processedEvent: CalendarEvent = {
            ...event,
            sourceCalendars,
            color: getCombinedEventColors({ ...event, sourceCalendars }),
          };

          return processedEvent;
        },
      );
      events.push(...processedLocalEvents);
    }

    getIntegrationsByType("calendar").forEach((integration) => {
      try {
        const integrationEvents = getCachedIntegrationData(
          "calendar",
          integration.id,
        ) as CalendarEvent[];

        if (integrationEvents && Array.isArray(integrationEvents)) {
          const processedEvents = integrationEvents.map(
            (event: CalendarEvent) => ({
              ...event,
              sourceCalendars: mapSourceCalendars(integration, event),
            }),
          );
          events.push(...processedEvents);
        }
      }
      catch (error) {
        consola.warn(
          `Use Calendar: Failed to get calendar events for integration ${getIntegrationLabel(integration.id)}:`,
          error,
        );
      }
    });

    const result = combineEvents(events);

    return result;
  });

  function getEventUserColors(
    event: CalendarEvent,
    options: {
      eventColor: string;
      useUserColors?: boolean;
      defaultColor: string;
    } = {
      eventColor: DEFAULT_LOCAL_EVENT_COLOR,
      defaultColor: DEFAULT_LOCAL_EVENT_COLOR,
    },
  ): string | string[] {
    const { eventColor, useUserColors = true, defaultColor } = options;

    if (useUserColors && event.users && event.users.length > 0) {
      const userColors = event.users
        .map(user => user.color)
        .filter(color => color && color !== null)
        .sort() as string[];

      if (userColors.length > 1) {
        return userColors;
      }
      else if (userColors.length === 1) {
        const result = userColors[0] || defaultColor;
        return result;
      }
    }

    if (Array.isArray(event.color)) {
      return event.color;
    }

    const result
      = (typeof event.color === "string" ? event.color : null)
        || eventColor
        || defaultColor;
    return result;
  }

  function mergeSourceCalendars(
    existingSources: SourceCalendar[] | undefined,
    incomingSources: SourceCalendar[] | undefined,
  ): SourceCalendar[] | undefined {
    const sources = [...(existingSources || []), ...(incomingSources || [])];
    if (sources.length === 0) {
      return undefined;
    }

    const sourceMap = new Map<string, SourceCalendar>();
    sources.forEach((source) => {
      if (!source) {
        return;
      }
      const key = `${source.integrationId}-${source.calendarId}`;
      if (!sourceMap.has(key)) {
        sourceMap.set(key, source);
      }
      else {
        const stored = sourceMap.get(key)!;
        if (!stored.canEdit && source.canEdit) {
          sourceMap.set(key, {
            ...stored,
            accessRole: "write",
            canEdit: true,
            eventId: source.eventId || stored.eventId,
          });
        }
        else if (source.eventId && !stored.eventId) {
          sourceMap.set(key, {
            ...stored,
            eventId: source.eventId,
          });
        }
      }
    });

    return Array.from(sourceMap.values());
  }

  function getCombinedEventColors(event: CalendarEvent): string | string[] {
    const hasMultipleSources = (event.sourceCalendars?.length ?? 0) > 1;
    if (!hasMultipleSources && isShiftEvent(event) && event.color !== undefined && event.color !== null) {
      if (Array.isArray(event.color))
        return event.color;
      if (typeof event.color === "string")
        return event.color;
    }

    const colors: string[] = [];

    if (event.sourceCalendars && event.sourceCalendars.length > 0) {
      event.sourceCalendars.forEach((source) => {
        if (source.userColor) {
          if (Array.isArray(source.userColor)) {
            colors.push(...source.userColor);
          }
          else {
            colors.push(source.userColor);
          }
        }
        else if (source.eventColor) {
          colors.push(source.eventColor);
        }
      });
    }

    const uniqueColors = [...new Set(colors)].sort();

    if (uniqueColors.length === 0) {
      return DEFAULT_LOCAL_EVENT_COLOR;
    }
    else if (uniqueColors.length === 1) {
      return uniqueColors[0]!;
    }

    return uniqueColors;
  }

  function combineEvents(events: CalendarEvent[]): CalendarEvent[] {
    const eventMap = new Map<string, CalendarEvent>();

    events.forEach((event) => {
      const startTime = parseStableDate(event.start).getTime();
      const endTime = parseStableDate(event.end).getTime();
      const key = `${normalizeMergeText(event.title)}-${startTime}-${endTime}-${normalizeMergeText(event.location)}-${normalizeMergeText(event.mergeDescription ?? event.description)}`;

      if (eventMap.has(key)) {
        const existingEvent = eventMap.get(key)!;

        const existingUserIds = new Set(
          existingEvent.users?.map(u => u.id) || [],
        );
        const newUsers
          = event.users?.filter(u => !existingUserIds.has(u.id)) || [];
        const allUsers = [...(existingEvent.users || []), ...newUsers];
        existingEvent.users = allUsers.sort((a, b) => a.id.localeCompare(b.id));

        existingEvent.sourceCalendars = mergeSourceCalendars(
          existingEvent.sourceCalendars,
          event.sourceCalendars,
        );

        existingEvent.color = getCombinedEventColors(existingEvent);
      }
      else {
        const newEvent = {
          ...event,
          sourceCalendars: event.sourceCalendars,
        };
        newEvent.color = getCombinedEventColors(newEvent);
        eventMap.set(key, newEvent);
      }
    });

    const result = Array.from(eventMap.values()).sort((a, b) => {
      const aStart = parseStableDate(a.start).getTime();
      const bStart = parseStableDate(b.start).getTime();
      return aStart - bStart;
    });

    return result;
  }

  function expandHex(hex: string) {
    const color = hex.replace("#", "");
    if (color.length === 3) {
      return color.split("").map(c => c + c).join("");
    }
    return color;
  }

  function lightenColor(hex: string, amount: number = 0.3): string {
    const color = expandHex(hex);

    const r = Number.parseInt(color.substring(0, 2), 16);
    const g = Number.parseInt(color.substring(2, 4), 16);
    const b = Number.parseInt(color.substring(4, 6), 16);

    const lightenedR = Math.round(r + (255 - r) * amount);
    const lightenedG = Math.round(g + (255 - g) * amount);
    const lightenedB = Math.round(b + (255 - b) * amount);

    const toHex = (n: number) => n.toString(16).padStart(2, "0");
    return `#${toHex(lightenedR)}${toHex(lightenedG)}${toHex(lightenedB)}`;
  }

  function getLuminance(hex: string): number {
    const color = expandHex(hex);

    const r = Number.parseInt(color.substring(0, 2), 16);
    const g = Number.parseInt(color.substring(2, 4), 16);
    const b = Number.parseInt(color.substring(4, 6), 16);

    const sRGB = [r, g, b].map((c) => {
      c = c / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });

    return 0.2126 * sRGB[0]! + 0.7152 * sRGB[1]! + 0.0722 * sRGB[2]!;
  }

  function contrastRatio(bgLuminance: number, fgLuminance: number) {
    const lighter = Math.max(bgLuminance, fgLuminance);
    const darker = Math.min(bgLuminance, fgLuminance);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function getTextColor(hex: string): string {
    const luminance = getLuminance(hex);
    const whiteContrast = contrastRatio(luminance, 1);
    const blackContrast = contrastRatio(luminance, 0);
    return blackContrast > whiteContrast ? "black" : "white";
  }

  function getAverageTextColor(colors: string[]): string {
    const validColors = colors.filter(c =>
      /^#(?:[0-9A-F]{3}){1,2}$/i.test(c),
    );
    if (validColors.length === 0)
      return "white";

    const totalLuminance = validColors.reduce((sum, color) => {
      return sum + getLuminance(color);
    }, 0);

    const averageLuminance = totalLuminance / validColors.length;
    const whiteContrast = contrastRatio(averageLuminance, 1);
    const blackContrast = contrastRatio(averageLuminance, 0);
    return blackContrast > whiteContrast ? "black" : "white";
  }

  function getEventColorClasses(
    color?: string | string[],
    spanningInfo?: {
      event?: CalendarEvent;
      currentDay?: Date;
      isFirstDay?: boolean;
      isLastDay?: boolean;
    },
  ): string | { style: string } {
    if (Array.isArray(color)) {
      if (color.length > 1) {
        let colorStops: string;

        if (
          spanningInfo
          && spanningInfo.event
          && spanningInfo.currentDay
          && !(spanningInfo.isFirstDay === true && spanningInfo.isLastDay === true)
        ) {
          const eventStart = parseStableDate(spanningInfo.event.start);
          const eventEnd = parseStableDate(spanningInfo.event.end);

          const totalDays
            = Math.floor(
              (eventEnd.getTime() - eventStart.getTime())
              / (1000 * 60 * 60 * 24),
            ) + 1;
          const dayDiff = Math.floor(
            (spanningInfo.currentDay.getTime() - eventStart.getTime())
            / (1000 * 60 * 60 * 24),
          );

          const daysPerColor = totalDays / color.length;

          const visibleColors: Array<{
            color: string;
            start: number;
            end: number;
          }> = [];

          if (totalDays === color.length) {
            const currentColor = color[dayDiff];
            const nextColor = color[dayDiff + 1];

            if (currentColor) {
              const baseSplit = 75;
              const dayOffset = dayDiff * 2;
              const adjustedSplit = Math.min(baseSplit + dayOffset, 100);

              visibleColors.push({
                color: currentColor,
                start: 0,
                end: nextColor ? adjustedSplit : 100,
              });
            }

            if (nextColor) {
              const baseSplit = 75;
              const dayOffset = dayDiff * 2;
              const adjustedSplit = Math.min(baseSplit + dayOffset, 100);

              visibleColors.push({
                color: nextColor,
                start: adjustedSplit,
                end: 100,
              });
            }
          }
          else {
            color.forEach((c, colorIndex) => {
              const colorStartDay = colorIndex * daysPerColor;
              const colorEndDay = (colorIndex + 1) * daysPerColor;

              if (colorStartDay <= dayDiff + 1 && colorEndDay >= dayDiff) {
                const dayStart = Math.max(0, colorStartDay - dayDiff);
                const dayEnd = Math.min(1, colorEndDay - dayDiff);

                visibleColors.push({
                  color: c,
                  start: dayStart * 100,
                  end: dayEnd * 100,
                });
              }
            });
          }

          const reversedColors = visibleColors.reverse();
          colorStops = reversedColors
            .map(({ color: c, start, end }) => {
              const lightenedColor = /^#(?:[0-9A-F]{3}){1,2}$/i.test(c)
                ? lightenColor(c, 0.4)
                : c;
              const flippedStart = 100 - end;
              const flippedEnd = 100 - start;
              return `${lightenedColor} ${flippedStart}%, ${lightenedColor} ${flippedEnd}%`;
            })
            .join(", ");
        }
        else {
          const stripeWidth = 100 / color.length;
          colorStops = color
            .map((c, index) => {
              const start = index * stripeWidth;
              const end = (index + 1) * stripeWidth;
              const lightenedColor = /^#(?:[0-9A-F]{3}){1,2}$/i.test(c)
                ? lightenColor(c, 0.4)
                : c;
              return `${lightenedColor} ${start}%, ${lightenedColor} ${end}%`;
            })
            .join(", ");
        }

        const textColor = getAverageTextColor(color);
        const shadowColor
          = textColor === "black" ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.5)";

        const result = {
          style: `background: linear-gradient(-45deg, ${colorStops}); color: ${textColor}; text-shadow: 0 1px 2px ${shadowColor};`,
        };

        return result;
      }
      else if (color.length === 1) {
        const singleColor = color[0];
        if (singleColor && /^#(?:[0-9A-F]{3}){1,2}$/i.test(singleColor)) {
          const lightenedColor = lightenColor(singleColor, 0.4);
          const textColor = getTextColor(lightenedColor);
          const shadowColor
            = textColor === "black" ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.5)";
          return {
            style: `background-color: ${lightenedColor}; color: ${textColor}; text-shadow: 0 1px 2px ${shadowColor};`,
          };
        }
      }
    }

    if (typeof color === "string" && /^#(?:[0-9A-F]{3}){1,2}$/i.test(color)) {
      const lightenedColor = lightenColor(color, 0.4);
      const textColor = getTextColor(lightenedColor);
      const shadowColor
        = textColor === "black" ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.5)";
      return {
        style: `background-color: ${lightenedColor}; color: ${textColor}; text-shadow: 0 1px 2px ${shadowColor};`,
      };
    }

    return "bg-secondary/20 hover:bg-secondary/30 text-elevated shadow-elevated/8 backdrop-blur-[2px]";
  }

  function isToday(date: Date) {
    return isSameLocalDay(date, getStableDate(), false);
  }

  function handleEventClick(
    calendarEvent: CalendarEvent,
    e: MouseEvent,
    emit: (name: "eventClick", event: CalendarEvent, e: MouseEvent) => void,
  ) {
    emit("eventClick", calendarEvent, e);
  }

  function scrollToDate(date: Date, view: "month" | "week" | "day" | "agenda") {
    if (view !== "month" && view !== "agenda")
      return;

    const targetDate = formatLocalDateKey(date);
    const dateElement = document.querySelector(`[data-date="${targetDate}"]`);
    const scrollableContainer = dateElement?.closest(".overflow-y-auto");
    if (!dateElement || !scrollableContainer)
      return;

    const stickyHeaderHeight = view === "month" ? 40 : 0;
    const padding = 20;
    const containerRect = scrollableContainer.getBoundingClientRect();
    const elementRect = dateElement.getBoundingClientRect();
    const scrollTop
      = scrollableContainer.scrollTop
        + (elementRect.top - containerRect.top)
        - stickyHeaderHeight
        - padding;

    scrollableContainer.scrollTo({
      top: scrollTop,
      behavior: "smooth",
    });
  }

  function useCalendarNavigation(
    stateKey: string,
    initialView: CalendarView = "week",
    options: {
      initialDate?: Date | null;
      isShortcutBlocked?: () => boolean;
      onViewChange?: (view: CalendarView) => void;
    } = {},
  ) {
    const currentDate = useState<Date>(stateKey, () => getStableDate());
    if (options.initialDate)
      currentDate.value = options.initialDate;
    const view = ref<CalendarView>(initialView);
    const viewRange = computed(() => getViewRange(currentDate.value, view.value));
    const monthWeeks = computed(() => getLocalMonthWeeks(currentDate.value));
    const agendaDays = computed(() => getLocalAgendaDays(currentDate.value));
    const isCurrentMonth = computed(() =>
      isSameMonth(currentDate.value, getStableDate()),
    );

    function setView(newView: CalendarView) {
      view.value = newView;
      options.onViewChange?.(newView);
    }

    const lastDay = ref(formatLocalDateKey(getStableDate()));
    let dayChangeTimeout: ReturnType<typeof setTimeout> | null = null;

    function clearDayChangeTimeout() {
      if (!dayChangeTimeout)
        return;
      clearTimeout(dayChangeTimeout);
      dayChangeTimeout = null;
    }

    function handlePrevious() {
      clearDayChangeTimeout();
      currentDate.value = shiftDateByView(currentDate.value, view.value, -1);
    }

    function handleNext() {
      clearDayChangeTimeout();
      currentDate.value = shiftDateByView(currentDate.value, view.value, 1);
    }

    function handleToday() {
      clearDayChangeTimeout();
      currentDate.value = getStableDate();
      nextTick(() => {
        scrollToDate(getStableDate(), view.value);
      });
    }

    watch(currentDate, () => {
      clearDayChangeTimeout();
    });

    watch(stableDate, (newDate) => {
      const newDay = formatLocalDateKey(newDate);
      if (newDay === lastDay.value)
        return;

      lastDay.value = newDay;
      clearDayChangeTimeout();
      dayChangeTimeout = setTimeout(() => {
        dayChangeTimeout = null;
        handleToday();
      }, 1000);
    });

    function handleKeyDown(e: KeyboardEvent) {
      if (
        options.isShortcutBlocked?.()
        || e.target instanceof HTMLInputElement
        || e.target instanceof HTMLTextAreaElement
        || (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey)
        return;

      const shortcutView = VIEW_SHORTCUTS[e.key.toLowerCase()];
      if (shortcutView)
        setView(shortcutView);
    }

    onMounted(() => {
      window.addEventListener("keydown", handleKeyDown, { passive: false });
    });

    onUnmounted(() => {
      window.removeEventListener("keydown", handleKeyDown);
      clearDayChangeTimeout();
    });

    return {
      currentDate,
      view,
      setView,
      handlePrevious,
      handleNext,
      handleToday,
      viewRange,
      monthWeeks,
      agendaDays,
      isCurrentMonth,
    };
  }

  function computedEventHeight(
    view: "month" | "week" | "day",
    customHeight?: number,
  ) {
    const defaultHeights = {
      month: 40,
      week: 64,
      day: 48,
    };

    return customHeight || defaultHeights[view];
  }

  function isSelectedDate(date: Date, selectedDate: Date) {
    return isSameLocalDay(date, selectedDate, false);
  }

  function handleDateSelect(
    date: Date,
    emit: (event: "dateSelect", date: Date) => void,
  ) {
    emit("dateSelect", date);
  }

  function getMiniCalendarWeeks(currentDate: Date): Date[][] {
    return getLocalMonthWeeks(currentDate);
  }

  function getAgendaEventsForDay(
    events: CalendarEvent[],
    day: Date,
  ): CalendarEvent[] {
    return sortEvents(getAllEventsForDay(events, day));
  }

  function isShiftEvent(event: CalendarEvent): boolean {
    const list = (integrations.value as readonly Integration[]) || [];
    if (!list.length)
      return false;
    const isShiftsIntegration = (id?: string) =>
      !!id && list.find(i => i.id === id)?.service === "shifts";
    if (isShiftsIntegration(event.integrationId))
      return true;
    return event.sourceCalendars?.some(sc => isShiftsIntegration(sc.integrationId)) ?? false;
  }

  function getAllEventsForDay(
    events: CalendarEvent[],
    day: Date,
  ): CalendarEvent[] {
    const result = events.filter((event) => {
      const eventStart = tryParseStableDate(event.start);
      const eventEnd = tryParseStableDate(event.end);
      if (!eventStart || !eventEnd)
        return false;

      const isSameStart = isSameLocalDay(day, eventStart, event.allDay);
      if (!event.allDay && isShiftEvent(event))
        return isSameStart;
      const isInRange = isLocalDayInRange(
        day,
        eventStart,
        eventEnd,
        event.allDay,
      );

      return isSameStart || isInRange;
    });

    return result;
  }

  function getEventsForDateRange(events: CalendarEvent[], start: Date, end: Date): CalendarEvent[] {
    return events.filter((event) => {
      const eventStart = tryParseStableDate(event.start);
      const eventEnd = tryParseStableDate(event.end);
      return !!eventStart && !!eventEnd && eventStart <= end && eventEnd >= start;
    });
  }

  function isPlaceholderEvent(event: CalendarEvent): boolean {
    return (
      event.id.startsWith("__placeholder_")
      || (event as PlaceholderEvent).isPlaceholder === true
    );
  }

  function sortEvents(events: CalendarEvent[]): CalendarEvent[] {
    return [...events].sort((a, b) => {
      return (
        parseStableDate(a.start).getTime() - parseStableDate(b.start).getTime()
      );
    });
  }

  return {
    allEvents: readonly(allEvents),

    isToday,
    handleEventClick,
    scrollToDate,
    computedEventHeight,
    isSelectedDate,
    handleDateSelect,
    getMiniCalendarWeeks,
    getAgendaEventsForDay,
    getAllEventsForDay,
    isShiftEvent,
    getEventsForDateRange,
    isPlaceholderEvent,
    sortEvents,
    lightenColor,
    getTextColor,
    getLuminance,
    getAverageTextColor,
    getEventColorClasses,
    combineEvents,
    getEventUserColors,

    getLocalTimeFromUTC,
    getEventStartTimeForInput,
    getEventEndTimeForInput,
    isSameLocalDay,
    isLocalDayInRange,
    formatLocalDateKey,
    parseLocalDateKey,
    appDayToDate,

    getLocalWeekDays,
    getLocalMonthWeeks,
    getLocalAgendaDays,
    useCalendarNavigation,
  };
}
