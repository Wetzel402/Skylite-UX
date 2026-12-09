import { useState } from "#app";
import { describe, expect, it, vi } from "vitest";

import type { Integration } from "~/types/database";

const { mockIsDemoMode } = vi.hoisted(() => ({
  mockIsDemoMode: vi.fn(() => false),
}));

vi.mock("../../../../app/lib/demo", async () => {
  const actual = await vi.importActual<typeof import("../../../../app/lib/demo")>("../../../../app/lib/demo");
  return {
    ...actual,
    isDemoMode: () => mockIsDemoMode(),
  };
});

import syncManagerPlugin, { isInitialCatchUpComplete } from "../../../../app/plugins/04.syncManager.client";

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

  it("seeds demo sync caches and marks connected without EventSource", async () => {
    mockIsDemoMode.mockReturnValue(true);
    const EventSourceSpy = vi.fn();
    const previousEventSource = globalThis.EventSource;
    // @ts-expect-error test override
    globalThis.EventSource = EventSourceSpy;
    vi.useFakeTimers();

    try {
      const nuxtApp = useNuxtApp();
      await nuxtApp.runWithContext(() => syncManagerPlugin(nuxtApp));
      await vi.advanceTimersByTimeAsync(0);

      expect(EventSourceSpy).not.toHaveBeenCalled();
      expect(useState("sync-connection-status").value).toBe("connected");
      expect(useState("sync-last-heartbeat").value).toBeInstanceOf(Date);
      expect(Object.keys(useState("sync-data").value || {}).length).toBeGreaterThan(0);
      expect(nuxtApp.payload.data["calendar-events-demo-integration-ical"]).toBeTruthy();
    }
    finally {
      vi.useRealTimers();
      globalThis.EventSource = previousEventSource;
      mockIsDemoMode.mockReturnValue(false);
    }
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
});
