import type { CalendarEvent } from "~/types/calendar";

import { getAppTimezone } from "~/lib/appTimezone";
import prisma from "~/lib/prisma";

import type { ICalEvent } from "../../../app/types/calendar";

import { expandRecurringEvents, getCalendarSyncWindow } from "../../utils/rrule";

export default defineEventHandler(async (event) => {
  try {
    const query = getQuery(event);
    const syncWindow = getCalendarSyncWindow();
    const startDate = query.start ? new Date(query.start as string) : syncWindow.start;
    const endDate = query.end ? new Date(query.end as string) : syncWindow.end;

    const events = await prisma.calendarEvent.findMany({
      select: {
        id: true,
        title: true,
        description: true,
        start: true,
        end: true,
        allDay: true,
        color: true,
        location: true,
        ical_event: true,
        users: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                avatar: true,
                color: true,
              },
            },
          },
        },
      },
      orderBy: {
        start: "asc",
      },
    });

    const mappedEvents: CalendarEvent[] = events.map(event => ({
      id: event.id,
      title: event.title,
      description: event.description || undefined,
      start: event.start,
      end: event.end,
      allDay: event.allDay,
      color: event.color as string | string[] | undefined,
      location: event.location || undefined,
      ical_event: event.ical_event as ICalEvent | undefined,
      users: event.users.map(ce => ce.user),
    }));

    const expandedEvents = expandRecurringEvents(
      mappedEvents,
      startDate,
      endDate,
      getAppTimezone(),
    );

    return expandedEvents.sort((a, b) =>
      new Date(a.start).getTime() - new Date(b.start).getTime(),
    );
  }
  catch (error) {
    throw createError({
      statusCode: 500,
      message: `Failed to fetch calendar events: ${error}`,
    });
  }
});
