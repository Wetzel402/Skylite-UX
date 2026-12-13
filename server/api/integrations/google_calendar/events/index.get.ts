import { consola } from "consola";
import { createError, defineEventHandler, getQuery } from "h3";

import { getAppTimezone } from "~/lib/appTimezone";

import { convertToCalendarEvent, createGoogleCalendarService, findGoogleCalendarIntegration, getUsedGoogleAuthCredentials, throwIfGoogleReauthRequired } from "../../../../integrations/google_calendar";
import { toLoggableError, toPublicError } from "../../../../utils/errors";
import { expandRecurringEvents, getCalendarSyncWindow } from "../../../../utils/rrule";

export default defineEventHandler(async (event) => {
  const integrationId = getQuery(event).integrationId as string;

  if (!integrationId || typeof integrationId !== "string") {
    throw createError({
      statusCode: 400,
      message: "integrationId is required",
    });
  }

  if (integrationId === "temp") {
    throw createError({
      statusCode: 400,
      message: "Cannot fetch events for temporary integration. Please complete OAuth authentication first.",
    });
  }

  const integration = await findGoogleCalendarIntegration(integrationId);
  const service = createGoogleCalendarService(integration);

  const settings = integration.settings as Record<string, unknown> || {};
  const calendars = (settings.calendars as { id: string; enabled: boolean }[]) || [];
  const selectedCalendars = calendars.filter(c => c.enabled).map(c => c.id);

  if (selectedCalendars.length === 0) {
    return { events: [], calendars: [] };
  }

  try {
    const events = await service.fetchEvents(selectedCalendars);
    const calendarEvents = events
      .map(item => convertToCalendarEvent(item, integrationId))
      .filter(item => item !== null);
    const { start: startDate, end: endDate } = getCalendarSyncWindow();
    const expandedEvents = expandRecurringEvents(
      calendarEvents,
      startDate,
      endDate,
      getAppTimezone(),
    );

    return { events: expandedEvents, calendars: settings.calendars || [] };
  }
  catch (error: unknown) {
    consola.error("Integrations Google Calendar Events: Failed to fetch events:", toLoggableError(error));

    await throwIfGoogleReauthRequired(integrationId, error, getUsedGoogleAuthCredentials(integration, service));

    throw toPublicError(error, "Failed to fetch Google Calendar events", 400);
  }
});
