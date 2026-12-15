import type { H3Event } from "h3";

import { consola } from "consola";
import { defineNitroPlugin } from "nitropack/runtime/plugin";

import type { Integration } from "../../app/types/database";
import type {
  CalendarIntegrationCapabilities,
  MealIntegrationCapabilities,
  ShoppingIntegrationCapabilities,
  TodoIntegrationCapabilities,
  TypedIntegrationCapabilities,
} from "../../app/types/integrations";
import type { ConnectedClient, ServerSyncEvent, SyncData, SyncInterval } from "../../app/types/sync";

import prisma from "../../app/lib/prisma";
import {
  bootstrapIntegrationRegistry,
  createIntegrationService,
  formatIntegrationLabel,
  integrationNeedsReauth,
  integrationRegistry,
} from "../../app/types/integrations";
import { getSyncIntervalKey } from "../../app/types/sync";
import { removeMissingUsersFromSettings } from "../utils/sanitizeIntegration";

type SetupIntegrationSyncResult = "ready" | "superseded" | "skipped_reauth";

const syncIntervals = new Map<string, SyncInterval>();
const connectedClients = new Set<ConnectedClient>();
const integrationServices = new Map<string, TypedIntegrationCapabilities>();
const setupGenerations = new Map<string, number>();
const syncAttemptSeq = new Map<string, number>();
const scheduledSyncInFlight = new Map<string, number>();
const catchUpFlights = new Map<string, Promise<void>>();
const pendingImmediateByIntegration = new Set<string>();
let setupTokenSeq = 0;
let scheduledFlightSeq = 0;

function beginSetupGeneration(integrationId: string): number {
  const next = ++setupTokenSeq;
  setupGenerations.set(integrationId, next);
  return next;
}

function isSetupCurrent(integrationId: string, generation: number): boolean {
  return setupGenerations.get(integrationId) === generation;
}

function beginSyncAttempt(intervalKey: string): number {
  const next = (syncAttemptSeq.get(intervalKey) ?? 0) + 1;
  syncAttemptSeq.set(intervalKey, next);
  return next;
}

function isSyncAttemptCurrent(intervalKey: string, attempt: number): boolean {
  return syncAttemptSeq.get(intervalKey) === attempt;
}

async function initializeIntegrationSync() {
  try {
    const integrations = await prisma.integration.findMany({
      where: { enabled: true },
    });

    for (const integration of integrations) {
      try {
        await setupIntegrationSync(integration as Integration);
      }
      catch (error) {
        consola.error(`Sync Manager: Failed to initialize sync for integration ${formatIntegrationLabel(integration)}:`, error);
      }
    }

    consola.debug(`Sync Manager: Initialized sync for ${integrations.length} enabled integrations`);
  }
  catch (error) {
    consola.error("Sync Manager: Failed to initialize integration sync:", error);
  }
}

async function stopSyncIfReauthNeeded(integration: Integration, generation: number): Promise<boolean> {
  const current = await prisma.integration.findUnique({
    where: { id: integration.id },
    select: { settings: true },
  }).catch((error: unknown) => {
    consola.warn(`Sync Manager: Could not check re-auth state for integration ${formatIntegrationLabel(integration)}:`, error);
    return null;
  });
  if (!isSetupCurrent(integration.id, generation))
    return true;
  if (!integrationNeedsReauth(current))
    return false;

  consola.info(`Sync Manager: Stopping sync for integration ${formatIntegrationLabel(integration)} until it is re-authorized`);
  clearIntegrationSync(integration.id, {
    dropPendingImmediate: true,
    matchGeneration: generation,
  });
  return true;
}

async function fetchSyncData(
  integrationType: string,
  service: TypedIntegrationCapabilities,
): Promise<SyncData | null> {
  switch (integrationType) {
    case "calendar":
      return await (service as CalendarIntegrationCapabilities).getEvents();
    case "shopping":
      return await (service as ShoppingIntegrationCapabilities).getShoppingLists();
    case "todo":
      return await (service as TodoIntegrationCapabilities).getTodos();
    case "meal":
      return await (service as MealIntegrationCapabilities).getMealPlans();
    default:
      return null;
  }
}

async function performIntegrationSync(
  integration: Integration,
  integrationType: string,
  service: TypedIntegrationCapabilities,
  generation: number,
) {
  const intervalKey = getSyncIntervalKey(integration.id, integrationType);
  const attempt = beginSyncAttempt(intervalKey);
  const syncStart = new Date();
  let success = false;
  let error: string | undefined;
  let data: SyncData | null = null;

  try {
    consola.debug(`Sync Manager: Syncing ${integrationType} for integration ${formatIntegrationLabel(integration)}...`);

    data = await fetchSyncData(integrationType, service);
    if (!data)
      throw new Error(`Unknown integration type: ${integrationType}`);

    success = true;
    consola.debug(`Sync Manager: Successfully synced ${integrationType} for integration ${formatIntegrationLabel(integration)}`);
  }
  catch (err) {
    error = err instanceof Error ? err.message : String(err);
    consola.error(`Sync Manager: Failed to sync ${integrationType} for integration ${formatIntegrationLabel(integration)}:`, err);
  }
  finally {
    if (!isSetupCurrent(integration.id, generation) || !isSyncAttemptCurrent(intervalKey, attempt)) {
      consola.debug(
        `Sync Manager: Discarded obsolete ${integrationType} sync for integration ${formatIntegrationLabel(integration)}`,
      );
    }
    else {
      const syncEvent: ServerSyncEvent = {
        type: "integration_sync",
        integrationId: integration.id,
        integrationType,
        service: integration.service,
        data: data || [],
        timestamp: syncStart,
        success,
        error,
      };

      const syncInterval = syncIntervals.get(intervalKey);
      if (syncInterval && success) {
        syncInterval.lastSync = syncStart;
        syncInterval.lastEvent = syncEvent;
      }

      broadcastToClients(syncEvent);
    }
  }
}

async function runGuardedIntegrationSync(
  integration: Integration,
  integrationType: string,
  service: TypedIntegrationCapabilities,
  generation: number,
) {
  const intervalKey = getSyncIntervalKey(integration.id, integrationType);
  if (scheduledSyncInFlight.has(intervalKey))
    return;

  const flight = ++scheduledFlightSeq;
  scheduledSyncInFlight.set(intervalKey, flight);
  try {
    await performIntegrationSync(integration, integrationType, service, generation);
  }
  finally {
    if (scheduledSyncInFlight.get(intervalKey) === flight)
      scheduledSyncInFlight.delete(intervalKey);
  }
}

function broadcastToClients(event: ServerSyncEvent) {
  if (connectedClients.size === 0) {
    return;
  }

  const eventData = `data: ${JSON.stringify(event)}\n\n`;
  const disconnectedClients: ConnectedClient[] = [];

  connectedClients.forEach((client) => {
    try {
      client.lastActivity = new Date();

      client.event.node.res.write(eventData);
    }
    catch (err) {
      consola.warn("Sync Manager: Failed to send event to client, marking for cleanup:", err);
      disconnectedClients.push(client);
    }
  });

  disconnectedClients.forEach((client) => {
    connectedClients.delete(client);
  });
}

function clearIntegrationSync(
  integrationId: string,
  options: {
    dropPendingImmediate?: boolean;
    matchGeneration?: number | null;
  } = {},
) {
  if (options.matchGeneration !== undefined) {
    const currentGeneration = setupGenerations.get(integrationId);
    const expectedGeneration = options.matchGeneration === null
      ? undefined
      : options.matchGeneration;
    if (currentGeneration !== expectedGeneration)
      return false;
  }

  setupGenerations.delete(integrationId);
  integrationServices.delete(integrationId);
  if (options.dropPendingImmediate)
    pendingImmediateByIntegration.delete(integrationId);
  let integrationName: string | undefined;
  for (const [key, syncInterval] of syncIntervals) {
    if (syncInterval.integrationId !== integrationId)
      continue;
    clearInterval(syncInterval.interval);
    syncIntervals.delete(key);
    syncAttemptSeq.delete(key);
    scheduledSyncInFlight.delete(key);
    integrationName = syncInterval.integrationName;
  }
  if (integrationName !== undefined)
    consola.debug(`Sync Manager: Cleared sync for integration ${formatIntegrationLabel({ id: integrationId, name: integrationName })}`);
  return true;
}

function clearAllSyncIntervals() {
  setupGenerations.clear();
  syncAttemptSeq.clear();
  scheduledSyncInFlight.clear();
  pendingImmediateByIntegration.clear();
  syncIntervals.forEach((syncInterval) => {
    clearInterval(syncInterval.interval);
  });
  syncIntervals.clear();
  catchUpFlights.clear();
  integrationServices.clear();
  connectedClients.clear();
  consola.debug("Sync Manager: Cleared all sync intervals");
}

function writeSyncEvent(event: H3Event, syncEvent: ServerSyncEvent) {
  event.node.res.write(`data: ${JSON.stringify(syncEvent)}\n\n`);
}

export async function setupIntegrationSync(
  integration: Integration,
  performImmediateSync = false,
): Promise<SetupIntegrationSyncResult> {
  let generation: number | undefined;

  if (performImmediateSync)
    pendingImmediateByIntegration.add(integration.id);

  try {
    bootstrapIntegrationRegistry();
    const config = integrationRegistry.get(integration.service);

    if (!config) {
      throw new Error(`No config found for integration ${formatIntegrationLabel(integration)} (${integration.service})`);
    }

    const generationBefore = setupGenerations.get(integration.id);
    const persistedRecord = await prisma.integration.findUnique({
      where: { id: integration.id },
    });

    if (setupGenerations.get(integration.id) !== generationBefore)
      return "superseded";

    const currentIntegration = (persistedRecord as Integration | null) ?? integration;

    if (integrationNeedsReauth(currentIntegration)) {
      const cleared = clearIntegrationSync(integration.id, {
        dropPendingImmediate: true,
        matchGeneration: generationBefore ?? null,
      });
      if (!cleared)
        return "superseded";
      consola.info(`Sync Manager: Skipping sync for integration ${formatIntegrationLabel(currentIntegration)} until it is re-authorized`);
      return "skipped_reauth";
    }

    clearIntegrationSync(integration.id);

    const setupGeneration = beginSetupGeneration(integration.id);
    generation = setupGeneration;

    const service = await createIntegrationService(currentIntegration);
    if (!isSetupCurrent(integration.id, setupGeneration))
      return "superseded";
    if (!service) {
      throw new Error(`Failed to create service for integration ${formatIntegrationLabel(currentIntegration)}`);
    }

    await service.initialize();
    if (!isSetupCurrent(integration.id, setupGeneration))
      return "superseded";

    const typedService = service as unknown as TypedIntegrationCapabilities;
    integrationServices.set(integration.id, typedService);

    const typeConfigs = config.types.filter(typeConfig => currentIntegration.types.includes(typeConfig.type));
    const installedTypes: string[] = [];
    const runImmediateSync = pendingImmediateByIntegration.has(integration.id);

    for (const { type, syncInterval } of typeConfigs) {
      if (!isSetupCurrent(integration.id, setupGeneration))
        return "superseded";

      const intervalKey = getSyncIntervalKey(integration.id, type);
      const interval = setInterval(async () => {
        if (await stopSyncIfReauthNeeded(currentIntegration, setupGeneration))
          return;
        if (!isSetupCurrent(integration.id, setupGeneration))
          return;
        await runGuardedIntegrationSync(currentIntegration, type, typedService, setupGeneration);
      }, syncInterval * 60 * 1000);

      syncIntervals.set(intervalKey, {
        integrationId: integration.id,
        integrationName: currentIntegration.name,
        integrationType: type,
        interval,
        lastSync: new Date(),
      });
      installedTypes.push(type);

      consola.debug(`Sync Manager: Set up ${type} sync for integration ${formatIntegrationLabel(currentIntegration)} - interval: ${syncInterval} minutes${runImmediateSync ? " with immediate sync" : ""}`);
    }

    if (runImmediateSync && installedTypes.length > 0) {
      if (!isSetupCurrent(integration.id, setupGeneration))
        return "superseded";
      await Promise.all(
        installedTypes.map(type =>
          runGuardedIntegrationSync(currentIntegration, type, typedService, setupGeneration),
        ),
      );
      if (!isSetupCurrent(integration.id, setupGeneration))
        return "superseded";
      pendingImmediateByIntegration.delete(integration.id);
    }

    if (!isSetupCurrent(integration.id, setupGeneration))
      return "superseded";

    return "ready";
  }
  catch (error) {
    if (generation === undefined || isSetupCurrent(integration.id, generation))
      pendingImmediateByIntegration.delete(integration.id);
    consola.error(`Sync Manager: Failed to set up sync for integration ${formatIntegrationLabel(integration)}:`, error);
    throw error;
  }
}

export async function sendCachedSyncData(event: H3Event, syncInterval: SyncInterval) {
  const { integrationId, integrationType } = syncInterval;
  const intervalKey = getSyncIntervalKey(integrationId, integrationType);
  const integration = await prisma.integration.findUnique({ where: { id: integrationId } });
  const service = integrationServices.get(integrationId);
  const currentAfterLookup = syncIntervals.get(intervalKey);

  if (!currentAfterLookup || currentAfterLookup !== syncInterval) {
    if (currentAfterLookup?.lastEvent) {
      writeSyncEvent(event, currentAfterLookup.lastEvent);
      consola.debug(`Sync Manager: Sent newer cached data for integration ${formatIntegrationLabel({ id: integrationId, name: currentAfterLookup.integrationName })} after stale reconnect lookup`);
    }
    else {
      consola.debug(`Sync Manager: Discarded stale reconnect catch-up for integration ${integrationId}:${integrationType}`);
    }
    return;
  }

  if (!integration || !service) {
    return;
  }

  if (integrationNeedsReauth(integration)) {
    consola.debug(
      `Sync Manager: Skipping reconnect catch-up for integration ${formatIntegrationLabel(integration)} until it is re-authorized`,
    );
    return;
  }

  if (syncInterval.lastEvent) {
    writeSyncEvent(event, syncInterval.lastEvent);
    consola.debug(`Sync Manager: Sent cached data for integration ${formatIntegrationLabel(integration)} to reconnecting client`);
    return;
  }

  let flight = catchUpFlights.get(intervalKey);
  if (!flight) {
    flight = rememberCatchUp(syncInterval, intervalKey, integration as Integration, service);
    catchUpFlights.set(intervalKey, flight);
    void flight.finally(() => {
      if (catchUpFlights.get(intervalKey) === flight)
        catchUpFlights.delete(intervalKey);
    });
  }

  await flight;

  const cached = syncIntervals.get(intervalKey);
  if (cached?.lastEvent)
    writeSyncEvent(event, cached.lastEvent);
}

async function rememberCatchUp(
  syncInterval: SyncInterval,
  intervalKey: string,
  integration: Integration,
  service: TypedIntegrationCapabilities,
) {
  const expectedCursor = syncInterval.lastSync.getTime();
  const syncStart = new Date();

  try {
    const data = await fetchSyncData(syncInterval.integrationType, service);
    const current = syncIntervals.get(intervalKey);
    if (!current || current !== syncInterval) {
      if (current?.lastEvent) {
        consola.debug(`Sync Manager: Sent newer cached data for integration ${formatIntegrationLabel(integration)} after stale reconnect fetch`);
      }
      else {
        consola.debug(`Sync Manager: Discarded stale reconnect fetch for integration ${formatIntegrationLabel(integration)}`);
      }
      return;
    }

    if (current.lastEvent) {
      consola.debug(`Sync Manager: Sent live cached data for integration ${formatIntegrationLabel(integration)} after reconnect fetch`);
      return;
    }

    if (current.lastSync.getTime() !== expectedCursor) {
      consola.debug(`Sync Manager: Discarded stale reconnect fetch for integration ${formatIntegrationLabel(integration)}`);
      return;
    }

    if (!data)
      return;

    const syncEvent: ServerSyncEvent = {
      type: "integration_sync",
      integrationId: integration.id,
      integrationType: syncInterval.integrationType,
      service: integration.service,
      data,
      timestamp: syncStart,
      success: true,
    };

    current.lastSync = syncStart;
    current.lastEvent = syncEvent;
    consola.debug(`Sync Manager: Sent cached data for integration ${formatIntegrationLabel(integration)} to reconnecting client`);
  }
  catch (error) {
    consola.error(`Sync Manager: Failed to send cached data for integration ${formatIntegrationLabel(integration)}:`, error);
  }
}

export function registerClient(event: H3Event) {
  const client: ConnectedClient = {
    event,
    lastActivity: new Date(),
  };
  connectedClients.add(client);
  consola.info(`Sync Manager: New client connected. Total clients: ${connectedClients.size}`);
}

export function unregisterClient(event: H3Event) {
  const clientToRemove = Array.from(connectedClients).find(
    client => client.event === event,
  );
  if (clientToRemove) {
    connectedClients.delete(clientToRemove);
    consola.info(`Sync Manager: Client disconnected. Total clients: ${connectedClients.size}`);
  }
}

export const syncManager = {
  setupIntegrationSync,
  clearIntegrationSync,
  clearAllSyncIntervals,
  registerClient,
  unregisterClient,
  getConnectedClientsCount: () => connectedClients.size,
  getActiveSyncIntervals: () => [...new Set(Array.from(syncIntervals.values(), syncInterval => syncInterval.integrationId))],
  getSyncIntervals: () => syncIntervals,
};

export async function cleanUpPhantomUserReferences(): Promise<number> {
  const integrations = await prisma.integration.findMany({ select: { id: true } });

  let updated = 0;
  for (const { id } of integrations) {
    const didUpdate = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM integrations WHERE id = ${id} FOR UPDATE`;
      const latest = await tx.integration.findUnique({
        where: { id },
        select: { settings: true },
      });
      if (!latest)
        return false;
      const users = await tx.user.findMany({ select: { id: true } });
      const settings = removeMissingUsersFromSettings(
        latest.settings,
        new Set(users.map(user => user.id)),
      );
      if (!settings)
        return false;
      await tx.integration.update({
        where: { id },
        data: { settings },
      });
      return true;
    });
    if (didUpdate)
      updated++;
  }
  return updated;
}

export default defineNitroPlugin(async (nitroApp) => {
  const runtimeConfig = useRuntimeConfig();
  if (runtimeConfig.public.demo) {
    consola.debug("Sync Manager: Skipping initialization in demo mode");
    return;
  }

  consola.start("Sync Manager: Initializing...");

  try {
    const updated = await cleanUpPhantomUserReferences();
    if (updated > 0) {
      consola.info(
        `Sync Manager: Removed deleted user references from ${updated} integration(s)`,
      );
    }
  }
  catch (error) {
    consola.error("Sync Manager: Failed to clean phantom user references:", error);
  }

  bootstrapIntegrationRegistry();
  consola.debug(`Sync Manager: Registered ${integrationRegistry.size} integration providers for server-side sync`);

  setInterval(() => {
    const now = new Date();
    const disconnectedClients: ConnectedClient[] = [];

    connectedClients.forEach((client) => {
      if (now.getTime() - client.lastActivity.getTime() > 5 * 60 * 1000) {
        disconnectedClients.push(client);
      }
    });

    disconnectedClients.forEach((client) => {
      connectedClients.delete(client);
    });

    if (disconnectedClients.length > 0) {
      consola.info(`Sync Manager: Cleaned up ${disconnectedClients.length} disconnected clients`);
    }
  }, 60 * 1000);

  await initializeIntegrationSync();

  nitroApp.hooks.hook("close", () => {
    consola.info("Sync Manager: Shutting down...");
    clearAllSyncIntervals();
  });
});
