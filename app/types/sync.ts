import type { CalendarEvent } from "~/types/calendar";
import type {
  ShoppingListWithItemsAndCount,
  TodoWithUser,
} from "~/types/database";
import type { MealPlanEntry } from "~/types/integrations";

export type SyncData
  = | CalendarEvent[]
    | ShoppingListWithItemsAndCount[]
    | TodoWithUser[]
    | MealPlanEntry[];

export type SyncEvent = {
  type:
    | "integration_sync"
    | "connection_established"
    | "sync_status"
    | "heartbeat";
  integrationId?: string;
  integrationType?: string;
  service?: string;
  data?: SyncData;
  timestamp: Date;
  success?: boolean;
  error?: string;
  message?: string;
  activeIntegrations?: string[];
  connectedClients?: number;
};

export type IntegrationSyncData = {
  [syncIntervalKey: string]: {
    data: SyncData;
    lastSync?: Date;
    success: boolean;
    error?: string;
  };
};

export type SyncConnectionStatus
  = | "connecting"
    | "connected"
    | "disconnected"
    | "error";

export type EventSourceStatus = "CONNECTING" | "OPEN" | "CLOSED";

export type SyncInterval = {
  integrationId: string;
  integrationName: string;
  integrationType: string;
  interval: NodeJS.Timeout;
  lastSync: Date;
  lastEvent?: ServerSyncEvent;
};

export type ConnectedClient = {
  event: {
    node: {
      res: {
        write: (data: string) => void;
      };
    };
  };
  lastActivity: Date;
};

export type ServerSyncEvent = {
  type: "integration_sync";
  integrationId: string;
  integrationType: string;
  service: string;
  data: SyncData;
  timestamp: Date;
  success: boolean;
  error?: string;
};

export function getIntegrationCacheKey(integrationType: string, integrationId: string): string {
  switch (integrationType) {
    case "calendar":
      return `calendar-events-${integrationId}`;
    case "shopping":
      return `shopping-lists-${integrationId}`;
    case "todo":
      return `todos-${integrationId}`;
    case "meal":
      return `meal-plans-${integrationId}`;
    default:
      return `${integrationType}-${integrationId}`;
  }
}

export function getSyncIntervalKey(integrationId: string, integrationType: string) {
  return `${integrationId}:${integrationType}`;
}
