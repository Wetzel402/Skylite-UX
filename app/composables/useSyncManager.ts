import { consola } from "consola";

import type { CalendarEvent } from "~/types/calendar";
import type { SyncData } from "~/types/sync";

import { isDemoMode } from "~/lib/demo";
import { getIntegrationCacheKey } from "~/types/sync";

export function useSyncManager() {
  const nuxtApp = useNuxtApp();
  const { getIntegrationLabel } = useIntegrations();

  const getCachedIntegrationData = (
    integrationType: string,
    integrationId: string,
  ) => {
    return nuxtApp.payload.data[getIntegrationCacheKey(integrationType, integrationId)];
  };

  const setCachedIntegrationData = (
    integrationType: string,
    integrationId: string,
    data: SyncData,
  ) => {
    const cacheKey = getIntegrationCacheKey(integrationType, integrationId);
    nuxtApp.payload.data[cacheKey] = data;
    const asyncData = nuxtApp._asyncData?.[cacheKey];
    if (asyncData?.data)
      asyncData.data.value = data;
  };

  const checkIntegrationCache = (
    integrationType: string,
    integrationId: string,
  ) => {
    return nuxtApp.payload.data[getIntegrationCacheKey(integrationType, integrationId)] !== undefined;
  };

  const purgeIntegrationCache = (
    integrationType: string,
    integrationId: string,
  ) => {
    const cacheKey = getIntegrationCacheKey(integrationType, integrationId);

    if (nuxtApp.payload.data[cacheKey] !== undefined) {
      delete nuxtApp.payload.data[cacheKey];
      consola.debug(
        `Use Sync Manager: Purged cache for ${integrationType} integration ${getIntegrationLabel(integrationId)}`,
      );
    }
  };

  const purgeCalendarEvents = (
    integrationId: string,
    calendarIds: string[],
  ) => {
    const cachedData = getCachedIntegrationData("calendar", integrationId);

    if (!cachedData || !Array.isArray(cachedData)) {
      consola.debug(
        `Use Sync Manager: No cache found for calendar integration ${getIntegrationLabel(integrationId)}`,
      );
      return;
    }

    const calendarIdSet = new Set(calendarIds);
    const filteredEvents = cachedData.filter((event: CalendarEvent) => {
      return !event.calendarId || !calendarIdSet.has(event.calendarId);
    });

    const removedCount = cachedData.length - filteredEvents.length;

    if (removedCount > 0) {
      setCachedIntegrationData("calendar", integrationId, filteredEvents);
      consola.debug(
        `Use Sync Manager: Purged ${removedCount} events from ${calendarIds.length} disabled calendar(s) in integration ${getIntegrationLabel(integrationId)}`,
      );
    }
  };

  const triggerImmediateSync = async (integrationId: string) => {
    try {
      consola.debug(
        `Use Sync Manager: Triggering immediate sync for integration ${getIntegrationLabel(integrationId)}`,
      );

      if (isDemoMode()) {
        return { success: true };
      }

      const response = await $fetch<{
        success?: boolean;
        needsReauth?: boolean;
        superseded?: boolean;
      }>("/api/sync/trigger", {
        method: "POST",
        body: { integrationId },
      });

      if (response?.success === false) {
        consola.debug(
          `Use Sync Manager: Immediate sync did not start for integration ${getIntegrationLabel(integrationId)}:`,
          response,
        );
        return response;
      }

      consola.debug(
        `Use Sync Manager: Immediate sync triggered successfully for integration ${getIntegrationLabel(integrationId)}`,
      );
      return response;
    }
    catch (error) {
      consola.error(
        `Use Sync Manager: Failed to trigger immediate sync for integration ${getIntegrationLabel(integrationId)}:`,
        error,
      );
      throw error;
    }
  };

  return {
    getCachedIntegrationData,
    setCachedIntegrationData,
    checkIntegrationCache,
    purgeIntegrationCache,
    purgeCalendarEvents,
    triggerImmediateSync,
  };
}
