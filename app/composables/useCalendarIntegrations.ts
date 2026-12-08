import { consola } from "consola";
import { computed, readonly } from "vue";

import type { CalendarEvent } from "~/types/calendar";
import type {
  CalendarConfig,
  CalendarIntegrationService,
  IntegrationService,
} from "~/types/integrations";

import { useIntegrations } from "./useIntegrations";

function isCalendarService(
  service: IntegrationService | null | undefined,
): service is CalendarIntegrationService {
  return (
    service !== null
    && service !== undefined
    && typeof (service as CalendarIntegrationService).getEvents === "function"
  );
}

export function useCalendarIntegrations() {
  const {
    getService,
    getIntegrationLabel,
    getIntegrationsByType,
  } = useIntegrations();

  const calendarIntegrations = computed(() => getIntegrationsByType("calendar"));

  const calendarServices = computed(() => {
    const services: Map<string, CalendarIntegrationService> = new Map();
    calendarIntegrations.value.forEach((integration) => {
      const service = getService(integration.id);
      if (isCalendarService(service)) {
        services.set(integration.id, service);
      }
    });
    return services;
  });

  function getCalendarAccessRole(
    integrationId: string,
    calendarId: string,
  ): "read" | "write" | null {
    const integration = calendarIntegrations.value.find(
      i => i.id === integrationId,
    );
    if (!integration)
      return null;

    const settings = integration.settings as { calendars?: CalendarConfig[] };
    const calendar = settings?.calendars?.find(c => c.id === calendarId);

    return calendar?.accessRole || null;
  }

  const updateCalendarEvent = async (
    integrationId: string,
    eventId: string,
    updates: Partial<CalendarEvent>,
  ): Promise<CalendarEvent> => {
    const service = calendarServices.value.get(integrationId);
    if (!service) {
      throw new Error(`Integration service not found for ${integrationId}`);
    }

    if (!service.updateEvent) {
      throw new Error(`Integration service does not support updating events`);
    }

    try {
      const updatedEvent = await service.updateEvent(eventId, updates);
      return updatedEvent;
    }
    catch (err) {
      consola.error(
        `Use Calendar Integrations: Error updating event ${eventId} in integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
      throw err;
    }
  };

  const getCalendarEvent = async (
    integrationId: string,
    eventId: string,
    calendarId?: string,
  ): Promise<CalendarEvent> => {
    const service = calendarServices.value.get(integrationId);
    if (!service) {
      throw new Error(`Integration service not found for ${integrationId}`);
    }

    if (!service.getEvent) {
      throw new Error(
        `Integration service does not support fetching individual events`,
      );
    }

    try {
      const event = await service.getEvent(eventId, calendarId);
      return event;
    }
    catch (err) {
      consola.error(`Error fetching event ${eventId}:`, err);
      throw err;
    }
  };

  const deleteCalendarEvent = async (
    integrationId: string,
    eventId: string,
    calendarId?: string,
  ): Promise<void> => {
    const service = calendarServices.value.get(integrationId);
    if (!service) {
      throw new Error(`Integration service not found for ${integrationId}`);
    }

    if (!service.deleteEvent) {
      throw new Error(`Integration service does not support deleting events`);
    }

    try {
      await service.deleteEvent(eventId, calendarId);
    }
    catch (err) {
      consola.error(
        `Use Calendar Integrations: Error deleting event ${eventId} in integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
      throw err;
    }
  };

  const addCalendarEvent = async (
    integrationId: string,
    calendarId: string,
    eventData: Partial<CalendarEvent>,
  ): Promise<CalendarEvent> => {
    const service = calendarServices.value.get(integrationId);
    if (!service) {
      throw new Error(`Integration service not found for ${integrationId}`);
    }

    if (!service.addEvent) {
      throw new Error(`Integration service does not support adding events`);
    }

    try {
      const event = await service.addEvent(calendarId, eventData);
      return event;
    }
    catch (err) {
      consola.error(
        `Use Calendar Integrations: Error adding event in integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
      throw err;
    }
  };

  return {
    calendarIntegrations: readonly(calendarIntegrations),

    getCalendarAccessRole,
    updateCalendarEvent,
    getCalendarEvent,
    deleteCalendarEvent,
    addCalendarEvent,
  };
}
