import { describe, expect, it, vi } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery } from "h3";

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

import { useDemoStore } from "../../../../app/lib/demo";
import appInit, { integrationServices } from "../../../../app/plugins/03.appInit";
import { getBrowserTimezone, isTimezoneRegistered } from "~/types/global";
import { isValidTimezone } from "~/types/ui";

function googleIntegration(id: string, settings: Record<string, unknown>): Integration {
  return {
    id,
    name: id,
    types: ["calendar"],
    service: "google",
    apiKey: null,
    baseUrl: null,
    icon: null,
    enabled: true,
    settings: { clientId: "client", ...settings },
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-01T00:00:00Z"),
  };
}

describe("03.appInit plugin", () => {
  it("should export integrationServices as a Map", () => {
    expect(integrationServices).toBeInstanceOf(Map);
  });

  it("loads demo fixtures without hitting /api when demo mode is on", async () => {
    mockIsDemoMode.mockReturnValue(true);
    const fetchSpy = vi.fn();
    const previousFetch = globalThis.$fetch;
    // @ts-expect-error test override
    globalThis.$fetch = fetchSpy;

    try {
      clearNuxtData();
      const nuxtApp = useNuxtApp();
      await nuxtApp.runWithContext(() => appInit(nuxtApp));
      expect(fetchSpy).not.toHaveBeenCalled();
      const demoStore = useDemoStore();
      expect(demoStore.value.users.length).toBeGreaterThan(0);
      expect(demoStore.value.todos.length).toBeGreaterThan(0);
      expect(demoStore.value.integrations.length).toBeGreaterThan(0);
      expect(demoStore.value.users[0]?.id).toBe("demo-user-john");
    }
    finally {
      globalThis.$fetch = previousFetch;
      mockIsDemoMode.mockReturnValue(false);
      clearNuxtData();
    }
  });

  it("should have run so that timezone state is set or app booted", () => {
    const nuxtApp = useNuxtApp();
    expect(nuxtApp).toBeDefined();

    expect(typeof getBrowserTimezone).toBe("function");
    expect(typeof isTimezoneRegistered).toBe("function");
    const tz = getBrowserTimezone();
    const registered = isTimezoneRegistered();
    expect(typeof registered).toBe("boolean");
    if (registered) {
      expect(tz).toBeDefined();
      expect(typeof tz).toBe("string");
    }
  });

  it("registers the configured timezone without fetching VTIMEZONE data", () => {
    const configuredTz = useRuntimeConfig().public.tz as string | undefined;
    if (configuredTz && isValidTimezone(configuredTz)) {
      expect(isTimezoneRegistered()).toBe(true);
      expect(getBrowserTimezone()).toBe(configuredTz);
    }
    else {
      expect(isTimezoneRegistered()).toBe(false);
    }
  });

  it("should allow integrationServices to store and retrieve by id", () => {
    const testId = "test-integration-service-id";
    const mockService = {
      initialize: () => Promise.resolve(),
      validate: () => Promise.resolve(true),
      getStatus: () => Promise.resolve({ isConnected: true, lastChecked: new Date() }),
    };
    integrationServices.set(testId, mockService as Parameters<typeof integrationServices.set>[1]);
    expect(integrationServices.get(testId)).toBe(mockService);
    integrationServices.delete(testId);
    expect(integrationServices.has(testId)).toBe(false);
  });

  it("skips services and data loads for integrations awaiting re-authorization", async () => {
    const requestedIds: unknown[] = [];
    const cleanups = [
      registerEndpoint("/api/integrations", () => [
        googleIntegration("int-flagged", { needsReauth: true }),
        googleIntegration("int-ready", {}),
      ]),
      registerEndpoint("/api/integrations/google_calendar/events", (event) => {
        requestedIds.push(getQuery(event).integrationId);
        return { events: [], calendars: [] };
      }),
    ];

    try {
      clearNuxtData();
      const nuxtApp = useNuxtApp();
      await nuxtApp.runWithContext(() => appInit(nuxtApp));

      expect(integrationServices.has("int-flagged")).toBe(false);
      expect(requestedIds).not.toContain("int-flagged");
      if (import.meta.server) {
        expect(integrationServices.has("int-ready")).toBe(false);
        expect(requestedIds).not.toContain("int-ready");
      }
      else {
        await vi.waitFor(() => {
          expect(integrationServices.has("int-ready")).toBe(true);
        });
        expect(requestedIds).toContain("int-ready");
      }
    }
    finally {
      cleanups.forEach(cleanup => cleanup());
      integrationServices.delete("int-ready");
      clearNuxtData();
    }
  });
});
