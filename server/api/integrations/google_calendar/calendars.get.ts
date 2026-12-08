import { consola } from "consola";
import { createError, defineEventHandler, getQuery } from "h3";

import { createGoogleCalendarService, findGoogleCalendarIntegration, getUsedGoogleAuthCredentials, throwIfGoogleReauthRequired } from "../../../integrations/google_calendar";
import { toLoggableError, toPublicError } from "../../../utils/errors";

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
      message: "Cannot fetch calendars for temporary integration. Please complete OAuth authentication first.",
    });
  }

  const integration = await findGoogleCalendarIntegration(integrationId);
  const service = createGoogleCalendarService(integration);

  try {
    const calendars = await service.listCalendars();
    return { calendars };
  }
  catch (error: unknown) {
    consola.error("Integrations Google Calendar Calendars: Failed to list calendars:", toLoggableError(error));

    await throwIfGoogleReauthRequired(integrationId, error, getUsedGoogleAuthCredentials(integration, service));

    throw toPublicError(error, "Failed to list Google calendars", 400);
  }
});
