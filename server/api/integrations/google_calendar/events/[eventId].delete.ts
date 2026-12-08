import { consola } from "consola";
import { createError, defineEventHandler, getQuery, getRouterParam } from "h3";

import { getBaseCalendarEventId } from "~/types/calendar";

import { createGoogleCalendarService, findGoogleCalendarIntegration, getUsedGoogleAuthCredentials, isGoogleCalendarNotFoundError, throwIfGoogleReauthRequired } from "../../../../integrations/google_calendar";
import { toLoggableError, toPublicError } from "../../../../utils/errors";

export default defineEventHandler(async (event) => {
  const eventId = getRouterParam(event, "eventId");
  const { integrationId, calendarId } = getQuery(event) as { integrationId?: string; calendarId?: string };

  if (!eventId) {
    throw createError({
      statusCode: 400,
      message: "eventId is required",
    });
  }

  if (!integrationId) {
    throw createError({
      statusCode: 400,
      message: "integrationId is required",
    });
  }

  const integration = await findGoogleCalendarIntegration(integrationId);
  const service = createGoogleCalendarService(integration);

  try {
    const baseEventId = getBaseCalendarEventId(eventId);

    if (calendarId) {
      await service.deleteEvent(calendarId, baseEventId);
      return { success: true };
    }

    try {
      const primaryEvent = await service.fetchEvent("primary", baseEventId);
      const calId = primaryEvent.calendarId || "primary";
      await service.deleteEvent(calId, baseEventId);
      return { success: true };
    }
    catch (error) {
      if (!isGoogleCalendarNotFoundError(error))
        throw error;
    }

    const calendars = await service.listCalendars();
    for (const cal of calendars) {
      try {
        await service.fetchEvent(cal.id, baseEventId);
        await service.deleteEvent(cal.id, baseEventId);
        return { success: true };
      }
      catch (error) {
        if (!isGoogleCalendarNotFoundError(error))
          throw error;
      }
    }

    throw createError({ statusCode: 404, message: "Event not found in any calendar" });
  }
  catch (error) {
    await throwIfGoogleReauthRequired(integrationId, error, getUsedGoogleAuthCredentials(integration, service));
    consola.error(`Failed to delete Google Calendar event ${eventId}:`, toLoggableError(error));
    throw toPublicError(error, "Failed to delete event");
  }
});
