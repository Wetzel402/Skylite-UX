import { consola } from "consola";

import type { Integration } from "~/types/database";
import type {
  EventSourceStatus,
  IntegrationSyncData,
  SyncConnectionStatus,
  SyncData,
  SyncEvent,
} from "~/types/sync";

import { ensureDemoStore, isDemoMode } from "~/lib/demo";
import { integrationNeedsReauth } from "~/types/integrations";
import { getSyncIntervalKey } from "~/types/sync";

const STARTING_TOAST_DELAY_MS = 400;

export function isInitialCatchUpComplete(
  integrations: Integration[] | null | undefined,
  syncData: IntegrationSyncData,
) {
  if (!integrations)
    return false;

  const waiting = integrations.filter(integration => integration.enabled && !integrationNeedsReauth(integration));
  if (waiting.length === 0)
    return true;

  return waiting.every(integration =>
    integration.types.every(type => syncData[getSyncIntervalKey(integration.id, type)] != null),
  );
}

function seedDemoSync(
  syncData: Ref<IntegrationSyncData>,
  connectionStatus: Ref<SyncConnectionStatus>,
  lastHeartbeat: Ref<Date | null>,
  setCachedIntegrationData: (integrationType: string, integrationId: string, data: SyncData) => void,
) {
  const store = ensureDemoStore();
  const now = new Date();
  const nextSyncData: IntegrationSyncData = {};

  for (const [integrationId, events] of Object.entries(store.value.integrationCalendarEvents)) {
    nextSyncData[getSyncIntervalKey(integrationId, "calendar")] = {
      data: events,
      lastSync: now,
      success: true,
    };
    setCachedIntegrationData("calendar", integrationId, events);
  }

  for (const [integrationId, lists] of Object.entries(store.value.integrationShoppingLists)) {
    nextSyncData[getSyncIntervalKey(integrationId, "shopping")] = {
      data: lists,
      lastSync: now,
      success: true,
    };
    setCachedIntegrationData("shopping", integrationId, lists);
  }

  for (const [integrationId, meals] of Object.entries(store.value.integrationMealPlans)) {
    nextSyncData[getSyncIntervalKey(integrationId, "meal")] = {
      data: meals,
      lastSync: now,
      success: true,
    };
    setCachedIntegrationData("meal", integrationId, meals);
  }

  syncData.value = nextSyncData;
  connectionStatus.value = "connected";
  lastHeartbeat.value = now;
  consola.debug("Sync Manager: Demo sync data seeded");
}

export default defineNuxtPlugin(() => {
  const { setCachedIntegrationData } = useSyncManager();
  const { getIntegrationLabel } = useIntegrations();

  const maxReconnectAttempts = 3;
  const reconnectDelay = 1000;
  const maxBackoffDelay = 60000;

  const syncData = useState<IntegrationSyncData>("sync-data", () => ({}));
  const connectionStatus = useState<SyncConnectionStatus>(
    "sync-connection-status",
    () => "disconnected",
  );
  const lastHeartbeat = useState<Date | null>(
    "sync-last-heartbeat",
    () => null,
  );

  if (isDemoMode()) {
    seedDemoSync(syncData, connectionStatus, lastHeartbeat, setCachedIntegrationData);
    return;
  }

  let eventSource: EventSource | null = null;
  const eventSourceData = ref<string | null>(null);
  const eventSourceStatus = ref<EventSourceStatus>("CLOSED");
  const eventSourceError = ref<Event | null>(null);
  let reconnectAttempts = 0;
  let reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;

  function connectEventSource() {
    if (
      eventSource
      && (eventSource.readyState === EventSource.OPEN
        || eventSource.readyState === EventSource.CONNECTING)
    ) {
      consola.debug("Sync Manager: Connection already exists, skipping");
      return;
    }

    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }

    try {
      const syncTimestamps: Record<string, string> = {};
      Object.keys(syncData.value).forEach((syncKey) => {
        const syncInfo = syncData.value[syncKey];
        if (syncInfo?.lastSync) {
          syncTimestamps[syncKey] = syncInfo.lastSync.toISOString();
        }
      });

      const queryString = new URLSearchParams(syncTimestamps).toString();
      const url = queryString
        ? `/api/sync/events?${queryString}`
        : "/api/sync/events";

      eventSource = new EventSource(url);

      eventSource.onopen = () => {
        eventSourceStatus.value = "OPEN";
        connectionStatus.value = "connected";
        consola.debug("Sync Manager: Connected to sync stream");
      };

      eventSource.onmessage = (event) => {
        if (!navigator.onLine) {
          consola.debug("Sync Manager: Ignoring message - client is offline");
          return;
        }

        if (eventSource && eventSource.readyState === EventSource.OPEN) {
          eventSourceData.value = event.data;
        }
        else {
          consola.debug(
            "Sync Manager: Ignoring message - EventSource not open (readyState:",
            eventSource?.readyState,
            ")",
          );
        }
      };

      eventSource.onerror = (error) => {
        if (!navigator.onLine) {
          consola.debug("Sync Manager: EventSource error - client is offline");
          if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
          eventSourceStatus.value = "CLOSED";
          connectionStatus.value = "disconnected";
          return;
        }

        if (eventSource) {
          if (eventSource.readyState === EventSource.CLOSED) {
            eventSourceStatus.value = "CLOSED";
            connectionStatus.value = "disconnected";
            eventSource.close();
            eventSource = null;
            attemptReconnect();
          }
          else if (eventSource.readyState === EventSource.CONNECTING) {
            eventSourceStatus.value = "CONNECTING";
          }
        }
        eventSourceError.value = error;
        consola.error(
          "Sync Manager: EventSource error:",
          error,
          "readyState:",
          eventSource?.readyState,
        );
      };

      eventSourceStatus.value = "CONNECTING";
      connectionStatus.value = "connecting";
    }
    catch (error) {
      consola.error("Sync Manager: Failed to create EventSource:", error);
      connectionStatus.value = "error";
    }
  }

  function attemptReconnect() {
    if (reconnectTimeoutId) {
      clearTimeout(reconnectTimeoutId);
      reconnectTimeoutId = null;
    }

    let delay: number;

    if (reconnectAttempts < maxReconnectAttempts) {
      delay = reconnectDelay * reconnectAttempts;
    }
    else {
      const backoffAttempt = reconnectAttempts - maxReconnectAttempts;
      delay = Math.min(reconnectDelay * 2 ** backoffAttempt, maxBackoffDelay);
    }

    const attemptNumber = reconnectAttempts + 1;
    const delaySeconds = Math.round(delay / 1000);

    if (reconnectAttempts < maxReconnectAttempts) {
      consola.debug(
        `Sync Manager: Attempting to reconnect to sync stream (attempt ${attemptNumber}/${maxReconnectAttempts})`,
      );
    }
    else {
      consola.warn(
        `Sync Manager: Attempting to reconnect to sync stream (attempt ${attemptNumber}, retrying in ${delaySeconds} seconds)`,
      );
    }

    reconnectTimeoutId = setTimeout(() => {
      reconnectAttempts++;
      reconnectTimeoutId = null;
      connectEventSource();
    }, delay);
  }

  if (import.meta.client) {
    const toast = useToast();
    const { isLoading } = useGlobalLoading();
    const { data: integrations } = useNuxtData<Integration[]>("integrations");
    let startingToastId: string | number | undefined;
    let startingTimer: ReturnType<typeof setTimeout> | null = null;
    let startingSettled = false;

    function dismissStartingToast() {
      if (startingTimer) {
        clearTimeout(startingTimer);
        startingTimer = null;
      }
      if (!startingToastId)
        return;
      toast.remove(startingToastId);
      startingToastId = undefined;
    }

    function syncStartingToast() {
      if (startingSettled)
        return;

      const list = integrations.value;
      if (!list)
        return;

      if (isInitialCatchUpComplete(list, syncData.value)) {
        startingSettled = true;
        dismissStartingToast();
        return;
      }

      if (isLoading.value || startingToastId || startingTimer)
        return;

      startingTimer = setTimeout(() => {
        startingTimer = null;
        if (startingSettled || isLoading.value)
          return;
        const current = integrations.value;
        if (!current || isInitialCatchUpComplete(current, syncData.value)) {
          startingSettled = true;
          return;
        }
        startingToastId = toast.add({
          title: "Skylite is starting...",
          icon: "i-lucide-info",
          color: "info",
          duration: 0,
        }).id;
      }, STARTING_TOAST_DELAY_MS);
    }

    setTimeout(() => {
      watch(eventSourceStatus, (newStatus) => {
        switch (newStatus) {
          case "CONNECTING":
            connectionStatus.value = "connecting";
            break;
          case "OPEN":
            connectionStatus.value = "connected";
            reconnectAttempts = 0;
            break;
          case "CLOSED":
            connectionStatus.value = "disconnected";
            attemptReconnect();
            break;
        }
      });

      watch(eventSourceData, (rawData) => {
        if (!rawData)
          return;

        try {
          const event: SyncEvent = JSON.parse(rawData);
          consola.debug(
            "Sync Manager: Received sync event:",
            event.type,
            event,
          );

          switch (event.type) {
            case "connection_established":
              consola.debug(
                "Sync Manager: Connected to sync stream:",
                event.message,
              );
              break;

            case "sync_status":
              consola.debug(
                `Sync Manager: Sync status: ${event.activeIntegrations?.length || 0} active integrations, ${event.connectedClients || 0} connected clients`,
              );
              break;

            case "heartbeat":
              lastHeartbeat.value = new Date(event.timestamp);
              break;

            case "integration_sync":
              if (event.integrationId && event.integrationType) {
                const syncKey = getSyncIntervalKey(event.integrationId, event.integrationType);
                const previous = syncData.value[syncKey];
                const appliedSuccessfully = Boolean(event.success);

                syncData.value[syncKey] = {
                  data: appliedSuccessfully ? (event.data || []) : (previous?.data || []),
                  lastSync: appliedSuccessfully
                    ? new Date(event.timestamp)
                    : previous?.lastSync,
                  success: appliedSuccessfully,
                  error: event.error,
                };

                if (appliedSuccessfully) {
                  setCachedIntegrationData(
                    event.integrationType,
                    event.integrationId,
                    event.data || [],
                  );
                }

                consola.debug(
                  `Sync Manager: Updated sync data for integration ${getIntegrationLabel(event.integrationId)}:`,
                  {
                    success: event.success,
                    hasData: !!event.data,
                    error: event.error,
                  },
                );
              }
              break;
          }
        }
        catch (error) {
          consola.error(
            "Sync Manager: Failed to parse sync event:",
            error,
            rawData,
          );
        }
      });

      watch(eventSourceError, (error) => {
        if (error) {
          consola.error("Sync Manager: Sync stream error:", error);
          connectionStatus.value = "error";
        }
      });

      watch([isLoading, syncData, integrations], syncStartingToast, { deep: true });
      syncStartingToast();
      connectEventSource();
    }, 0);
  }

  function cleanup() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
  }

  if (import.meta.client) {
    window.addEventListener("beforeunload", cleanup);

    window.addEventListener("online", () => {
      consola.debug(
        "Sync Manager: Network came online, attempting to reconnect",
      );

      if (reconnectTimeoutId) {
        clearTimeout(reconnectTimeoutId);
        reconnectTimeoutId = null;
      }

      if (!eventSource || eventSource.readyState === EventSource.CLOSED) {
        reconnectAttempts = 0;
        connectEventSource();
      }
    });

    window.addEventListener("offline", () => {
      consola.debug("Sync Manager: Network went offline");
      if (eventSource) {
        eventSource.close();
        eventSource = null;
        eventSourceStatus.value = "CLOSED";
        connectionStatus.value = "disconnected";
      }
    });
  }
});
