<script setup lang="ts">
import type {
  CalendarEvent,
  IntegrationTarget,
  SourceCalendar,
} from "~/types/calendar";
import type { Integration } from "~/types/database";

import { useAlertToast } from "~/composables/useAlertToast";
import { useCalendar } from "~/composables/useCalendar";
import { useCalendarEvents } from "~/composables/useCalendarEvents";
import { useCalendarIntegrations } from "~/composables/useCalendarIntegrations";
import { useIntegrations } from "~/composables/useIntegrations";
import { useSyncManager } from "~/composables/useSyncManager";
import { getBaseCalendarEventId } from "~/types/calendar";
import { getIntegrationCapabilities } from "~/types/integrations";
import { getIntegrationCacheKey } from "~/types/sync";

const { allEvents, getEventUserColors } = useCalendar();
const { showError, showSuccess } = useAlertToast();
const { addCalendarEvent, updateCalendarEvent, deleteCalendarEvent, getCalendarAccessRole }
  = useCalendarIntegrations();
const { calendarView: initialCalendarView, setCalendarView } = useViewPreferences();

const { getCachedIntegrationData, setCachedIntegrationData } = useSyncManager();

const WRITE_CAPABILITIES = ["edit_events", "add_events", "delete_events"];

function getCachedEvents(integrationId: string): CalendarEvent[] {
  const cached = getCachedIntegrationData("calendar", integrationId);
  return Array.isArray(cached) ? [...(cached as CalendarEvent[])] : [];
}

function setCachedEvents(integrationId: string, events: CalendarEvent[]) {
  setCachedIntegrationData("calendar", integrationId, events);
}

function restoreCachedEvent(
  integrationId: string,
  eventId: string,
  previousEvent: CalendarEvent | undefined,
) {
  const current = getCachedEvents(integrationId);
  if (!previousEvent) {
    setCachedEvents(integrationId, current.filter(e => e.id !== eventId));
    return;
  }
  setCachedEvents(
    integrationId,
    current.some(e => e.id === eventId)
      ? current.map(e => (e.id === eventId ? previousEvent : e))
      : [...current, previousEvent],
  );
}

function restoreNativeCachedEvent(
  cachedEvents: CalendarEvent[] | null | undefined,
  eventId: string,
  previousEvent: CalendarEvent | undefined,
) {
  if (!cachedEvents)
    return;
  if (!previousEvent) {
    const index = cachedEvents.findIndex(e => e.id === eventId);
    if (index !== -1)
      cachedEvents.splice(index, 1);
    return;
  }
  const index = cachedEvents.findIndex(e => e.id === eventId);
  if (index === -1)
    cachedEvents.push(previousEvent);
  else
    cachedEvents[index] = previousEvent;
}

function refreshCachedEvents(integrationId: string) {
  return refreshNuxtData(getIntegrationCacheKey("calendar", integrationId));
}

function getWritableSourceTargets(event: CalendarEvent): IntegrationTarget[] {
  const writableSources = event.sourceCalendars?.filter(
    source => source.canEdit,
  );
  if (writableSources && writableSources.length > 0) {
    return writableSources.map(source => ({
      integrationId: source.integrationId,
      calendarId: source.calendarId,
    }));
  }
  if (event.integrationId) {
    return [
      {
        integrationId: event.integrationId,
        calendarId: event.calendarId,
      },
    ];
  }
  return [];
}

function separateLocalAndIntegrationCalendars(event: {
  id: string;
  sourceCalendars?: readonly SourceCalendar[] | SourceCalendar[];
}): {
  localCalendar: { eventId: string } | null;
  integrationTargets: IntegrationTarget[];
} {
  const writableSources
    = (event.sourceCalendars as SourceCalendar[] | undefined)?.filter(
      source => source.canEdit,
    ) || [];

  const localCalendar
    = writableSources.find(
      source =>
        source.calendarId === "local"
        || !source.integrationId
        || source.integrationId === "",
    ) || null;

  const integrationTargets = writableSources
    .filter(
      source =>
        source.calendarId !== "local"
        && source.integrationId
        && source.integrationId !== "",
    )
    .map(source => ({
      integrationId: source.integrationId!,
      calendarId: source.calendarId,
    }));

  return {
    localCalendar: localCalendar
      ? {
          eventId: getBaseCalendarEventId(
            localCalendar.eventId || event.id,
          ),
        }
      : null,
    integrationTargets,
  };
}

async function createIntegrationEvent(
  event: CalendarEvent,
  target: IntegrationTarget,
): Promise<void> {
  if (!target.calendarId) {
    throw new Error("Missing calendarId for integration event");
  }

  const tempId = `temp-${target.integrationId}-${Date.now()}`;
  const tempEvent: CalendarEvent = {
    ...event,
    id: tempId,
    integrationId: target.integrationId,
    calendarId: target.calendarId || undefined,
    createdAt: new Date(),
    updatedAt: new Date(),
    color: getEventUserColors(event),
  } as CalendarEvent;

  setCachedEvents(target.integrationId, [...getCachedEvents(target.integrationId), tempEvent]);

  try {
    const created = await addCalendarEvent(
      target.integrationId,
      target.calendarId,
      {
        ...event,
        integrationId: target.integrationId,
        calendarId: target.calendarId,
      } as CalendarEvent,
    );

    setCachedEvents(
      target.integrationId,
      getCachedEvents(target.integrationId).map(e => (e.id === tempId ? created : e)),
    );
    await refreshCachedEvents(target.integrationId);
  }
  catch (error) {
    restoreCachedEvent(target.integrationId, tempId, undefined);
    throw error;
  }
}

async function updateIntegrationEvent(
  event: CalendarEvent,
  target: IntegrationTarget,
  baseEventId: string,
): Promise<void> {
  const previousEvent = getCachedEvents(target.integrationId).find(e => e.id === baseEventId);

  setCachedEvents(
    target.integrationId,
    getCachedEvents(target.integrationId).map(e => (e.id === baseEventId
      ? {
          ...e,
          ...event,
          id: e.id,
          integrationId: target.integrationId,
          calendarId: target.calendarId || e.calendarId,
        } as CalendarEvent
      : e)),
  );

  try {
    await updateCalendarEvent(target.integrationId, baseEventId, {
      ...event,
      integrationId: target.integrationId,
      calendarId: target.calendarId,
    } as CalendarEvent);
    await refreshCachedEvents(target.integrationId);
  }
  catch (error) {
    restoreCachedEvent(target.integrationId, baseEventId, previousEvent);
    throw error;
  }
}

async function handleEventAdd(event: CalendarEvent) {
  try {
    if (!event.integrationId) {
      const { data: cachedEvents } = useNuxtData("calendar-events");

      const newEvent = {
        ...event,
        id: `temp-${Date.now()}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      if (cachedEvents.value && Array.isArray(cachedEvents.value)) {
        cachedEvents.value.push(newEvent);
      }

      try {
        const eventColor = getEventUserColors(event);
        const { createEvent } = useCalendarEvents();
        const createdEvent = await createEvent({
          title: event.title,
          description: event.description,
          start: event.start,
          end: event.end,
          allDay: event.allDay,
          color: eventColor,
          location: event.location,
          ical_event: event.ical_event,
          users: event.users,
        });

        if (cachedEvents.value && Array.isArray(cachedEvents.value)) {
          const tempIndex = cachedEvents.value.findIndex(
            (e: CalendarEvent) => e.id === newEvent.id,
          );
          if (tempIndex !== -1) {
            cachedEvents.value[tempIndex] = createdEvent;
          }
        }

        showSuccess("Event Created", "Local event created successfully");
      }
      catch (error) {
        restoreNativeCachedEvent(cachedEvents.value, newEvent.id, undefined);
        throw error;
      }
    }
    else {
      const targets = getWritableSourceTargets(event);
      if (targets.length === 0) {
        showError(
          "Calendar Not Selected",
          "Please select a writable calendar for this event.",
        );
        return;
      }

      for (const target of targets) {
        if (!target.calendarId) {
          showError(
            "Calendar Not Selected",
            "Please select a calendar for this event.",
          );
          return;
        }
        await createIntegrationEvent(event, target);
      }
      showSuccess("Event Created", "Calendar event created successfully");
    }
  }
  catch {
    showError(
      "Failed to Create Event",
      "Failed to create the event. Please try again.",
    );
  }
}

async function handleEventUpdate(event: CalendarEvent) {
  try {
    const writableSources
      = event.sourceCalendars?.filter(source => source.canEdit) || [];

    if (writableSources.length > 0) {
      const { localCalendar, integrationTargets }
        = separateLocalAndIntegrationCalendars(event);

      const updatePromises: Promise<void>[] = [];
      const errors: Error[] = [];

      if (localCalendar) {
        const localUpdatePromise = (async () => {
          const { data: cachedEvents } = useNuxtData("calendar-events");
          const previousEvents = cachedEvents.value
            ? [...cachedEvents.value]
            : [];

          try {
            if (cachedEvents.value && Array.isArray(cachedEvents.value)) {
              const eventIndex = cachedEvents.value.findIndex(
                (e: CalendarEvent) => e.id === localCalendar.eventId,
              );
              if (eventIndex !== -1) {
                cachedEvents.value[eventIndex] = {
                  ...cachedEvents.value[eventIndex],
                  ...event,
                };
              }
            }

            const eventColor = getEventUserColors(event);
            const { updateEvent } = useCalendarEvents();
            await updateEvent(localCalendar.eventId, {
              title: event.title,
              description: event.description,
              start: event.start,
              end: event.end,
              allDay: event.allDay,
              color: eventColor,
              location: event.location,
              ical_event: event.ical_event,
              users: event.users,
            });
          }
          catch (error) {
            restoreNativeCachedEvent(
              cachedEvents.value,
              localCalendar.eventId,
              previousEvents.find(e => e.id === localCalendar.eventId),
            );
            errors.push(error as Error);
            throw error;
          }
        })();
        updatePromises.push(localUpdatePromise);
      }

      for (const target of integrationTargets) {
        const integrationUpdatePromise = (async () => {
          try {
            const sourceCalendar = event.sourceCalendars?.find(
              sc =>
                sc.integrationId === target.integrationId
                && sc.calendarId === target.calendarId,
            );
            const eventId
              = sourceCalendar?.eventId
                || getBaseCalendarEventId(event.id);
            await updateIntegrationEvent(event, target, eventId as string);
          }
          catch (error) {
            errors.push(error as Error);
            throw error;
          }
        })();
        updatePromises.push(integrationUpdatePromise);
      }

      const results = await Promise.allSettled(updatePromises);
      const failed = results.filter(r => r.status === "rejected");

      if (failed.length > 0) {
        const errorMessages = failed
          .map((r) => {
            if (r.status === "rejected") {
              return r.reason?.message || "Unknown error";
            }
            return "";
          })
          .filter(Boolean);
        showError(
          "Partial Update Failure",
          `Some calendars failed to update: ${errorMessages.join(", ")}`,
        );
      }
      else {
        const updatedCount = localCalendar
          ? integrationTargets.length + 1
          : integrationTargets.length;
        showSuccess(
          "Event Updated",
          `Calendar event updated successfully in ${updatedCount} calendar${updatedCount > 1 ? "s" : ""}`,
        );
      }
    }
    else if (!event.integrationId) {
      const { data: cachedEvents } = useNuxtData("calendar-events");
      const previousEvents = cachedEvents.value ? [...cachedEvents.value] : [];

      if (cachedEvents.value && Array.isArray(cachedEvents.value)) {
        const eventIndex = cachedEvents.value.findIndex(
          (e: CalendarEvent) => e.id === event.id,
        );
        if (eventIndex !== -1) {
          cachedEvents.value[eventIndex] = {
            ...cachedEvents.value[eventIndex],
            ...event,
          };
        }
      }

      try {
        const eventColor = getEventUserColors(event);
        const { updateEvent } = useCalendarEvents();
        await updateEvent(event.id, {
          title: event.title,
          description: event.description,
          start: event.start,
          end: event.end,
          allDay: event.allDay,
          color: eventColor,
          location: event.location,
          ical_event: event.ical_event,
          users: event.users,
        });

        showSuccess("Event Updated", "Local event updated successfully");
      }
      catch (error) {
        restoreNativeCachedEvent(
          cachedEvents.value,
          event.id,
          previousEvents.find(e => e.id === event.id),
        );
        throw error;
      }
    }
    else {
      const targets = getWritableSourceTargets(event);
      if (targets.length === 0) {
        showError(
          "Read Only Event",
          "No connected calendars allow edits for this event.",
        );
        return;
      }

      for (const target of targets) {
        const sourceCalendar = event.sourceCalendars?.find(
          sc =>
            sc.integrationId === target.integrationId
            && sc.calendarId === target.calendarId,
        );
        const eventId
          = sourceCalendar?.eventId
            || getBaseCalendarEventId(event.id);
        await updateIntegrationEvent(event, target, eventId as string);
      }

      showSuccess("Event Updated", "Calendar event updated successfully");
    }
  }
  catch {
    showError(
      "Failed to Update Event",
      "Failed to update the event. Please try again.",
    );
  }
}

async function handleEventDelete(eventId: string) {
  try {
    const baseEventId = getBaseCalendarEventId(eventId);
    const event = allEvents.value.find(e => e.id === eventId)
      || allEvents.value.find(e => getBaseCalendarEventId(e.id) === baseEventId);

    if (!event) {
      showError("Event Not Found", "The event could not be found.");
      return;
    }

    const writableSources
      = event.sourceCalendars?.filter(source => source.canEdit) || [];

    if (writableSources.length > 0) {
      const { localCalendar, integrationTargets }
        = separateLocalAndIntegrationCalendars({
          id: event.id,
          sourceCalendars: event.sourceCalendars as
          | SourceCalendar[]
          | undefined,
        } as { id: string; sourceCalendars?: SourceCalendar[] });

      const deletePromises: Promise<void>[] = [];
      const errors: Error[] = [];

      if (localCalendar) {
        const localDeletePromise = (async () => {
          const { data: cachedEvents } = useNuxtData("calendar-events");
          const previousEvents = cachedEvents.value
            ? [...cachedEvents.value]
            : [];

          try {
            if (cachedEvents.value && Array.isArray(cachedEvents.value)) {
              cachedEvents.value = cachedEvents.value.filter(
                (e: CalendarEvent) => e.id !== localCalendar.eventId,
              );
            }

            const { deleteEvent } = useCalendarEvents();
            await deleteEvent(localCalendar.eventId);
          }
          catch (error) {
            restoreNativeCachedEvent(
              cachedEvents.value,
              localCalendar.eventId,
              previousEvents.find(e => e.id === localCalendar.eventId),
            );
            errors.push(error as Error);
            throw error;
          }
        })();
        deletePromises.push(localDeletePromise);
      }

      for (const target of integrationTargets) {
        const integrationDeletePromise = (async () => {
          const sourceCalendar = event.sourceCalendars?.find(
            sc =>
              sc.integrationId === target.integrationId
              && sc.calendarId === target.calendarId,
          );
          const baseEventId
            = sourceCalendar?.eventId
              || getBaseCalendarEventId(event.id);

          const previousEvent = getCachedEvents(target.integrationId).find(e => e.id === baseEventId);

          try {
            setCachedEvents(
              target.integrationId,
              getCachedEvents(target.integrationId).filter(e => e.id !== baseEventId),
            );
            await deleteCalendarEvent(
              target.integrationId,
              baseEventId,
              target.calendarId || undefined,
            );
            await refreshCachedEvents(target.integrationId);
          }
          catch (error) {
            restoreCachedEvent(target.integrationId, baseEventId, previousEvent);
            await refreshCachedEvents(target.integrationId);
            errors.push(error as Error);
            throw error;
          }
        })();
        deletePromises.push(integrationDeletePromise);
      }

      const results = await Promise.allSettled(deletePromises);
      const failed = results.filter(r => r.status === "rejected");

      if (failed.length > 0) {
        const errorMessages = failed
          .map((r) => {
            if (r.status === "rejected") {
              return r.reason?.message || "Unknown error";
            }
            return "";
          })
          .filter(Boolean);
        showError(
          "Partial Delete Failure",
          `Some calendars failed to delete: ${errorMessages.join(", ")}`,
        );
      }
      else {
        const deletedCount = localCalendar
          ? integrationTargets.length + 1
          : integrationTargets.length;
        showSuccess(
          "Event Deleted",
          `Calendar event deleted successfully from ${deletedCount} calendar${deletedCount > 1 ? "s" : ""}`,
        );
      }
    }
    else if (!event.integrationId) {
      const { data: cachedEvents } = useNuxtData("calendar-events");
      const previousEvents = cachedEvents.value ? [...cachedEvents.value] : [];

      if (cachedEvents.value && Array.isArray(cachedEvents.value)) {
        cachedEvents.value.splice(
          0,
          cachedEvents.value.length,
          ...cachedEvents.value.filter((e: CalendarEvent) => e.id !== eventId),
        );
      }

      try {
        const { deleteEvent } = useCalendarEvents();
        await deleteEvent(eventId);
        showSuccess("Event Deleted", "Local event deleted successfully");
      }
      catch (error) {
        restoreNativeCachedEvent(
          cachedEvents.value,
          eventId,
          previousEvents.find(e => e.id === eventId),
        );
        throw error;
      }
    }
    else {
      const baseEventId = getBaseCalendarEventId(event.id);
      const previousEvent = getCachedEvents(event.integrationId).find(e => e.id === baseEventId);

      setCachedEvents(
        event.integrationId,
        getCachedEvents(event.integrationId).filter(e => e.id !== baseEventId),
      );

      try {
        await deleteCalendarEvent(
          event.integrationId,
          baseEventId,
          event.calendarId,
        );

        await refreshCachedEvents(event.integrationId);
        showSuccess("Event Deleted", "Calendar event deleted successfully");
      }
      catch (error) {
        restoreCachedEvent(event.integrationId, baseEventId, previousEvent);
        await refreshCachedEvents(event.integrationId);
        throw error;
      }
    }
  }
  catch {
    showError(
      "Failed to Delete Event",
      "Failed to delete the event. Please try again.",
    );
  }
}

function getEventIntegrationCapabilities(
  event: CalendarEvent,
): { capabilities: string[]; serviceName?: string } | undefined {
  const { integrations } = useIntegrations();

  const sources: { integrationId: string; isReadOnly: (capabilities: string[]) => boolean }[] = event.sourceCalendars?.length
    ? event.sourceCalendars.map(source => ({
        integrationId: source.integrationId,
        isReadOnly: () => !source.canEdit,
      }))
    : getWritableSourceTargets(event).map(target => ({
        integrationId: target.integrationId,
        isReadOnly: capabilities => !!target.calendarId
          && capabilities.includes("select_calendars")
          && getCalendarAccessRole(target.integrationId, target.calendarId) === "read",
      }));

  const capabilitySet = new Set<string>();
  const serviceNames = new Set<string>();

  sources.forEach(({ integrationId, isReadOnly }) => {
    const integration = (integrations.value as readonly Integration[]).find(i => i.id === integrationId);
    if (!integration)
      return;

    const capabilities = getIntegrationCapabilities(integration.service, ["calendar"]);
    if (!capabilities.length)
      return;
    serviceNames.add(integration.service);

    const readOnly = isReadOnly(capabilities);
    capabilities
      .filter(capability => !readOnly || !WRITE_CAPABILITIES.includes(capability))
      .forEach(capability => capabilitySet.add(capability));
  });

  if (capabilitySet.size === 0)
    return undefined;

  return {
    capabilities: Array.from(capabilitySet),
    serviceName: serviceNames.size === 1 ? Array.from(serviceNames)[0] : undefined,
  };
}
</script>

<template>
  <div>
    <CalendarMainView
      :events="allEvents as CalendarEvent[]"
      :initial-view="initialCalendarView"
      :get-integration-capabilities="getEventIntegrationCapabilities"
      @event-add="handleEventAdd"
      @event-update="handleEventUpdate"
      @event-delete="handleEventDelete"
      @view-change="setCalendarView"
    />
  </div>
</template>
