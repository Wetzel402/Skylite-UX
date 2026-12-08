import { consola } from "consola";
import { createError, defineEventHandler, getQuery, setResponseHeaders } from "h3";

import { getSyncIntervalKey } from "~/types/sync";

import { sendCachedSyncData, syncManager } from "../../plugins/02.syncManager";

export default defineEventHandler(async (event) => {
  let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  let cleanedUp = false;
  let settleStream: (() => void) | null = null;

  function cleanup() {
    if (cleanedUp)
      return;
    cleanedUp = true;
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }
    syncManager.unregisterClient(event);
    if (!event.node.res.writableEnded && !event.node.res.destroyed) {
      try {
        event.node.res.end();
      }
      catch (error) {
        consola.debug("Sync Events: Failed to end sync stream response during cleanup:", error);
      }
    }
    settleStream?.();
    settleStream = null;
  }

  try {
    setResponseHeaders(event, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Cache-Control",
    });

    const query = getQuery(event);
    const clientLastSync: Record<string, Date> = {};

    Object.keys(query).forEach((syncKey) => {
      const timestamp = query[syncKey];
      if (typeof timestamp !== "string")
        return;
      const parsed = new Date(timestamp);
      if (Number.isNaN(parsed.getTime())) {
        consola.warn(`Sync Events: Invalid timestamp for sync key ${syncKey}: ${timestamp}`);
        return;
      }
      clientLastSync[syncKey] = parsed;
    });

    syncManager.registerClient(event);

    event.node.req.on("close", () => {
      consola.info("Sync Events: Client disconnected from sync stream");
      cleanup();
    });

    event.node.req.on("error", (err) => {
      if (import.meta.dev && err.message?.includes("aborted")) {
        consola.debug("Sync Events: Client disconnected (expected during dev)");
      }
      else {
        consola.error("Sync Events: Error in sync stream connection:", err);
      }
      cleanup();
    });

    event.node.res.on("close", () => {
      cleanup();
    });

    const initialEvent = {
      type: "connection_established",
      timestamp: new Date(),
      message: "Connected to sync stream",
    };

    event.node.res.write(`data: ${JSON.stringify(initialEvent)}\n\n`);

    const activeSyncIntervals = syncManager.getActiveSyncIntervals();
    const statusEvent = {
      type: "sync_status",
      timestamp: new Date(),
      activeIntegrations: activeSyncIntervals,
      connectedClients: syncManager.getConnectedClientsCount(),
    };

    event.node.res.write(`data: ${JSON.stringify(statusEvent)}\n\n`);

    const syncIntervals = syncManager.getSyncIntervals();
    for (const syncInterval of syncIntervals.values()) {
      if (cleanedUp || event.node.res.writableEnded || event.node.res.destroyed)
        break;

      const clientTimestamp = clientLastSync[
        getSyncIntervalKey(syncInterval.integrationId, syncInterval.integrationType)
      ];
      const serverLastSync = syncInterval.lastSync;

      if (!clientTimestamp || serverLastSync > clientTimestamp) {
        await sendCachedSyncData(event, syncInterval);
      }
    }

    if (cleanedUp || event.node.res.writableEnded || event.node.res.destroyed)
      return;

    return await new Promise<void>((resolve) => {
      settleStream = resolve;
      heartbeatInterval = setInterval(() => {
        if (cleanedUp || event.node.res.writableEnded || event.node.res.destroyed) {
          cleanup();
          return;
        }
        try {
          const heartbeatEvent = {
            type: "heartbeat",
            timestamp: new Date(),
          };
          event.node.res.write(`data: ${JSON.stringify(heartbeatEvent)}\n\n`);
        }
        catch {
          consola.warn("Sync Events: Failed to send heartbeat, client may have disconnected");
          cleanup();
        }
      }, 30000);
    });
  }
  catch (error) {
    cleanup();
    consola.error("Sync Events: Error setting up sync stream:", error);
    throw createError({
      statusCode: 500,
      message: "Failed to establish sync stream",
    });
  }
});
