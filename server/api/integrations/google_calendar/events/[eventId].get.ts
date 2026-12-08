import { consola } from "consola";
import { createError, defineEventHandler, getQuery, getRouterParam } from "h3";

import { convertToCalendarEvent, createGoogleCalendarService, findGoogleCalendarIntegration, getUsedGoogleAuthCredentials, throwIfGoogleReauthRequired } from "../../../../integrations/google_calendar";
import { toLoggableError, toPublicError } from "../../../../utils/errors";

export default defineEventHandler(async (event) => {
  const eventId = getRouterParam(event, "eventId");
  const integrationId = getQuery(event).integrationId as string;
  const calendarId = getQuery(event).calendarId as string;

  if (!eventId || typeof eventId !== "string") {
    throw createError({
      statusCode: 400,
      message: "eventId is required",
    });
  }

  if (!integrationId || typeof integrationId !== "string") {
    throw createError({
      statusCode: 400,
      message: "integrationId is required",
    });
  }

  if (!calendarId || typeof calendarId !== "string") {
    throw createError({
      statusCode: 400,
      message: "calendarId is required",
    });
  }

  const integration = await findGoogleCalendarIntegration(integrationId);
  const service = createGoogleCalendarService(integration);

  try {
    const calendarEvent = convertToCalendarEvent(
      await service.fetchEvent(calendarId, eventId),
      integrationId,
    );
    if (!calendarEvent) {
      throw createError({
        statusCode: 404,
        message: "Google Calendar event not found",
      });
    }
    return calendarEvent;
  }
  catch (error: unknown) {
    consola.error(`Integrations Google Calendar Event: Failed to fetch event ${eventId}:`, toLoggableError(error));

    await throwIfGoogleReauthRequired(integrationId, error, getUsedGoogleAuthCredentials(integration, service));

    throw toPublicError(error, "Failed to fetch Google Calendar event", 500);
  }
});
