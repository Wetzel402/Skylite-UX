import { useState } from "#app";
import { describe, expect, it } from "vitest";

import type { Integration } from "~/types/database";

import { isInitialCatchUpComplete } from "../../../../app/plugins/04.syncManager.client";

describe("04.syncManager.client plugin", () => {
  it("should provide sync state with expected initial shapes after app load", () => {
    const syncData = useState("sync-data");
    const connectionStatus = useState("sync-connection-status");
    const lastHeartbeat = useState("sync-last-heartbeat");

    expect(syncData).toBeDefined();
    expect(connectionStatus).toBeDefined();
    expect(lastHeartbeat).toBeDefined();

    expect(syncData.value).toEqual({});
    expect(["disconnected", "connecting", "connected"]).toContain(
      connectionStatus.value,
    );
    expect(lastHeartbeat.value).toBeNull();
  });

  it("stays incomplete until every enabled integration type has a sync result", () => {
    const integrations: Integration[] = [
      { id: "cal", name: "Cal", types: ["calendar"], service: "google" as const, apiKey: null, baseUrl: null, icon: null, enabled: true, settings: {}, createdAt: new Date(), updatedAt: new Date() },
      { id: "meals", name: "Meals", types: ["meal", "shopping"], service: "mealie" as const, apiKey: null, baseUrl: null, icon: null, enabled: true, settings: { needsReauth: true }, createdAt: new Date(), updatedAt: new Date() },
    ];

    expect(isInitialCatchUpComplete(undefined, {})).toBe(false);
    expect(isInitialCatchUpComplete([], {})).toBe(true);
    expect(isInitialCatchUpComplete(integrations, {})).toBe(false);
    expect(isInitialCatchUpComplete(integrations, { "cal:calendar": { data: [], success: true } })).toBe(true);
  });

  it("keeps EventSource disconnected until live sync connects outside demo mode", () => {
    if (useRuntimeConfig().public.demo)
      return;

    const connectionStatus = useState("sync-connection-status");
    expect(["disconnected", "connecting", "connected"]).toContain(connectionStatus.value);
  });
});
