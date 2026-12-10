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
import { getBrowserTimezone, isTimezoneRegistered, setBrowserTimezone, setTimezoneRegistered } from "~/types/global";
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
    const previousTimezone = getBrowserTimezone();
    const previousRegistered = isTimezoneRegistered();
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

      const { data: usersCache } = useNuxtData("users");
      const { data: todosCache } = useNuxtData("todos");
      expect(usersCache.value?.length).toBeGreaterThan(0);
      expect(usersCache.value?.[0]?.id).toBe("demo-user-john");
      expect(todosCache.value?.length).toBeGreaterThan(0);
      expect(integrationServices.size).toBeGreaterThan(0);
      expect(integrationServices.has("demo-integration-mealie")).toBe(true);
    }
    finally {
      globalThis.$fetch = previousFetch;
      mockIsDemoMode.mockReturnValue(false);
      setBrowserTimezone(previousTimezone ?? "");
      setTimezoneRegistered(previousRegistered);
      integrationServices.delete("demo-integration-mealie");
      clearNuxtData();
    }
  });

  it("registers the visitor timezone in demo mode", async () => {
    if (!import.meta.client)
      return;

    mockIsDemoMode.mockReturnValue(true);
    const previousTimezone = getBrowserTimezone();
    const previousRegistered = isTimezoneRegistered();
    const resolvedOptions = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...new Intl.DateTimeFormat().resolvedOptions(),
      timeZone: "Asia/Tokyo",
    });

    try {
      clearNuxtData();
      const nuxtApp = useNuxtApp();
      await nuxtApp.runWithContext(() => appInit(nuxtApp));
      expect(getBrowserTimezone()).toBe("Asia/Tokyo");
      expect(isTimezoneRegistered()).toBe(true);
    }
    finally {
      resolvedOptions.mockRestore();
      mockIsDemoMode.mockReturnValue(false);
      setBrowserTimezone(previousTimezone ?? "");
      setTimezoneRegistered(previousRegistered);
      clearNuxtData();
    }
  });

  it("falls back to the configured timezone when the visitor zone is invalid", async () => {
    if (!import.meta.client)
      return;

    mockIsDemoMode.mockReturnValue(true);
    const previousTimezone = getBrowserTimezone();
    const previousRegistered = isTimezoneRegistered();
    const configuredTz = useRuntimeConfig().public.tz as string | undefined;
    const resolvedOptions = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...new Intl.DateTimeFormat().resolvedOptions(),
      timeZone: "Not/ARealZone",
    });

    try {
      clearNuxtData();
      const nuxtApp = useNuxtApp();
      await nuxtApp.runWithContext(() => appInit(nuxtApp));
      if (configuredTz && isValidTimezone(configuredTz)) {
        expect(getBrowserTimezone()).toBe(configuredTz);
        expect(isTimezoneRegistered()).toBe(true);
      }
      else {
        expect(isTimezoneRegistered()).toBe(false);
      }
    }
    finally {
      resolvedOptions.mockRestore();
      mockIsDemoMode.mockReturnValue(false);
      setBrowserTimezone(previousTimezone ?? "");
      setTimezoneRegistered(previousRegistered);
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
