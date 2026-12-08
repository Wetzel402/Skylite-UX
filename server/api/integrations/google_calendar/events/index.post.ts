import { consola } from "consola";
import { createError, defineEventHandler, readBody } from "h3";

import type { CalendarEvent } from "~/types/calendar";

import { convertToCalendarEvent, createGoogleCalendarService, findGoogleCalendarIntegration, getUsedGoogleAuthCredentials, throwIfGoogleReauthRequired } from "../../../../integrations/google_calendar";
import { toLoggableError, toPublicError } from "../../../../utils/errors";
import { rruleObjectToString } from "../../../../utils/rrule";

export default defineEventHandler(async (event) => {
  let integrationId: string | undefined;
  let integration: Awaited<ReturnType<typeof findGoogleCalendarIntegration>> | undefined;
  let hasLoadedIntegration = false;
  let service: ReturnType<typeof createGoogleCalendarService> | undefined;

  try {
    const body = await readBody(event);
    const { integrationId: bodyIntegrationId, calendarId, ...eventData }: { integrationId: string; calendarId: string } & CalendarEvent = body;
    integrationId = bodyIntegrationId;

    if (!integrationId || !calendarId) {
      throw createError({
        statusCode: 400,
        message: "integrationId and calendarId are required",
      });
    }

    integration = await findGoogleCalendarIntegration(integrationId);
    hasLoadedIntegration = true;
    service = createGoogleCalendarService(integration);

    const startDate = new Date(eventData.start);
    const endDate = new Date(eventData.end);

    const googleEventData = {
      summary: eventData.title,
      description: eventData.description,
      location: eventData.location,
      start: eventData.allDay
        ? { date: startDate.toISOString().split("T")[0] }
        : { dateTime: startDate.toISOString(), timeZone: "UTC" },
      end: eventData.allDay
        ? { date: endDate.toISOString().split("T")[0] }
        : { dateTime: endDate.toISOString(), timeZone: "UTC" },
      recurrence: eventData.ical_event?.rrule ? [rruleObjectToString(eventData.ical_event.rrule)] : undefined,
    };

    const createdEvent = await service.addEvent(calendarId, googleEventData);

    const calendarEvent = convertToCalendarEvent(createdEvent, integrationId, calendarId);
    if (!calendarEvent) {
      throw createError({
        statusCode: 502,
        message: "Google Calendar returned an event without a valid start time",
      });
    }
    return calendarEvent;
  }
  catch (error: unknown) {
    consola.error("Integrations Google Calendar Event Creation: Failed to create event:", toLoggableError(error));

    if (integrationId && hasLoadedIntegration && integration) {
      await throwIfGoogleReauthRequired(integrationId, error, getUsedGoogleAuthCredentials(integration, service));
    }

    throw toPublicError(error, "Failed to create Google Calendar event", 400);
  }
});
