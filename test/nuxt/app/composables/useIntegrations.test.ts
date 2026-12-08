import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError, readBody, setResponseStatus } from "h3";

import type { Integration } from "~/types/database";

const testDate = new Date("2026-01-26T12:00:00Z");

const {
  consolaMock,
  mockUseNuxtData,
  mockRefreshNuxtData,
  integrationsDataRef,
  integrationServicesMap,
  mockCreateIntegrationService,
  mockTriggerImmediateSync,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue");
  const consola = {
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  };
  const dataRef = ref([]);
  const store = new Map();
  store.set("integrations", dataRef);

  const useNuxtDataMock = vi.fn((key: string) => {
    if (!store.has(key)) {
      store.set(key, ref(null));
    }
    return { data: store.get(key)! };
  });

  const refreshNuxtDataMock = vi.fn(async (key: string) => {
    if (key === "integrations" && store.has(key)) {
      store.get(key)!.value = dataRef.value;
    }
    return undefined;
  });

  const integrationServices = new Map<string, unknown>();
  const createIntegrationServiceMock = vi.fn();
  const triggerImmediateSyncMock = vi.fn().mockResolvedValue(undefined);

  return {
    consolaMock: consola,
    mockUseNuxtData: useNuxtDataMock,
    mockRefreshNuxtData: refreshNuxtDataMock,
    integrationsDataRef: dataRef,
    integrationServicesMap: integrationServices,
    mockCreateIntegrationService: createIntegrationServiceMock,
    mockTriggerImmediateSync: triggerImmediateSyncMock,
  };
});

vi.mock("consola", () => ({
  consola: consolaMock,
}));

vi.mock("../../../../app/plugins/03.appInit", () => ({
  integrationServices: integrationServicesMap,
  default: vi.fn(),
}));

vi.mock("../../../../app/types/integrations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../app/types/integrations")>();
  return {
    ...actual,
    createIntegrationService: (...args: unknown[]) =>
      mockCreateIntegrationService(...args),
  };
});

mockNuxtImport("useNuxtData", () => mockUseNuxtData);
mockNuxtImport("refreshNuxtData", () => mockRefreshNuxtData);
mockNuxtImport("useSyncManager", () => () => ({
  triggerImmediateSync: mockTriggerImmediateSync,
}));

import { generateUniqueName, useIntegrations, useShiftsData } from "../../../../app/composables/useIntegrations";

describe("useIntegrations", () => {
  const mockIntegrations: Integration[] = [
    {
      id: "int-1",
      name: "Test Integration",
      types: ["calendar"],
      service: "ical",
      apiKey: null,
      baseUrl: null,
      icon: null,
      enabled: true,
      settings: null,
      createdAt: testDate,
      updatedAt: testDate,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    integrationsDataRef.value = [...mockIntegrations];
    integrationServicesMap.clear();
  });

  it("should return integrations from useNuxtData", () => {
    const { integrations } = useIntegrations();
    expect(integrations.value).toEqual(mockIntegrations);
  });

  it("should return empty array when integrations data is null", () => {
    integrationsDataRef.value = null;
    const { integrations } = useIntegrations();
    expect(integrations.value).toEqual([]);
  });

  it("should return multiple integrations when data has many items", () => {
    const many = [
      ...mockIntegrations,
      { ...mockIntegrations[0]!, id: "int-2", name: "Second" },
      { ...mockIntegrations[0]!, id: "int-3", name: "Third" },
    ];
    integrationsDataRef.value = many;
    const { integrations } = useIntegrations();
    expect(integrations.value).toHaveLength(3);
  });

  describe("fetchIntegrations", () => {
    it("should call refreshNuxtData with integrations key", async () => {
      const { fetchIntegrations } = useIntegrations();
      await fetchIntegrations();
      expect(mockRefreshNuxtData).toHaveBeenCalledWith("integrations");
    });

    it("should call consola.error when refreshNuxtData rejects", async () => {
      mockRefreshNuxtData.mockRejectedValueOnce(new Error("network error"));
      const { fetchIntegrations } = useIntegrations();
      await fetchIntegrations();
      expect(consolaMock.error).toHaveBeenCalledWith(
        "Use Integrations: Error refreshing integrations:",
        expect.any(Error),
      );
    });
  });

  describe("initialized", () => {
    it("should be false when integrations array is empty", () => {
      integrationsDataRef.value = [];
      const { initialized } = useIntegrations();
      expect(initialized.value).toBe(false);
    });

    it("should be false when enabled integrations exist but services map has no ids", () => {
      const { initialized } = useIntegrations();
      expect(initialized.value).toBe(false);
    });

    it("should be true when all enabled integrations have a service in the map", () => {
      integrationServicesMap.set("int-1", {});
      const { initialized } = useIntegrations();
      expect(initialized.value).toBe(true);
    });

    it("should be false when one enabled integration has no service", () => {
      integrationsDataRef.value = [
        ...mockIntegrations,
        { ...mockIntegrations[0]!, id: "int-2", enabled: true },
      ];
      integrationServicesMap.set("int-1", {});
      const { initialized } = useIntegrations();
      expect(initialized.value).toBe(false);
    });

    it("ignores enabled integrations awaiting re-authorization", () => {
      integrationsDataRef.value = [
        ...mockIntegrations,
        { ...mockIntegrations[0]!, id: "int-reauth", settings: { needsReauth: true } },
      ];
      integrationServicesMap.set("int-1", {});
      const { initialized, servicesInitializing } = useIntegrations();
      expect(initialized.value).toBe(true);
      expect(servicesInitializing.value).toBe(false);
    });
  });

  describe("servicesInitializing", () => {
    it("should be false when integrations array is empty", () => {
      integrationsDataRef.value = [];
      const { servicesInitializing } = useIntegrations();
      expect(servicesInitializing.value).toBe(false);
    });

    it("should be true when enabled integrations exist but not initialized", () => {
      const { servicesInitializing } = useIntegrations();
      expect(servicesInitializing.value).toBe(true);
    });

    it("should be false when initialized", () => {
      integrationServicesMap.set("int-1", {});
      const { servicesInitializing } = useIntegrations();
      expect(servicesInitializing.value).toBe(false);
    });
  });

  describe("getIntegrationsByType", () => {
    it("should return enabled integrations matching the type", () => {
      integrationsDataRef.value = [
        ...mockIntegrations,
        { ...mockIntegrations[0]!, id: "int-2", enabled: false },
        { ...mockIntegrations[0]!, id: "int-3", types: ["calendar", "meal"] },
      ];
      const { getIntegrationsByType } = useIntegrations();
      expect(getIntegrationsByType("calendar").map(i => i.id)).toEqual(["int-1", "int-3"]);
      expect(getIntegrationsByType("meal").map(i => i.id)).toEqual(["int-3"]);
      expect(getIntegrationsByType("shopping")).toHaveLength(0);
    });
  });

  describe("getService", () => {
    it("should return service from integrationServices map", () => {
      const stub = { init: vi.fn() };
      integrationServicesMap.set("int-1", stub);
      const { getService } = useIntegrations();
      expect(getService("int-1")).toBe(stub);
      expect(getService("missing")).toBeUndefined();
    });
  });

  describe("save errors", () => {
    const cleanups: (() => void)[] = [];

    afterEach(() => {
      cleanups.splice(0).forEach(cleanup => cleanup());
    });

    function failingEndpoint(path: string, method: "POST" | "PUT" | "DELETE", statusCode: number, message?: string) {
      cleanups.push(registerEndpoint(path, {
        method,
        handler: (event) => {
          setResponseStatus(event, statusCode);
          return message ? { statusCode, message } : { statusCode };
        },
      }));
    }

    it("rethrows the server message when creating fails", async () => {
      failingEndpoint("/api/integrations", "POST", 400, "Connection test failed: Failed to fetch iCal events");
      const { createIntegration } = useIntegrations();
      const { id: _, ...input } = mockIntegrations[0]!;
      await expect(createIntegration(input)).rejects.toThrow(/^Connection test failed: Failed to fetch iCal events$/);
    });

    it("rethrows the server message when updating fails", async () => {
      failingEndpoint("/api/integrations/int-1", "PUT", 400, "Name is required");
      const { updateIntegration } = useIntegrations();
      await expect(updateIntegration("int-1", { name: "" })).rejects.toThrow(/^Name is required$/);
    });

    it("rethrows the server message when deleting fails", async () => {
      failingEndpoint("/api/integrations/int-1", "DELETE", 404, "Integration not found");
      const { deleteIntegration } = useIntegrations();
      await expect(deleteIntegration("int-1")).rejects.toThrow(/^Integration not found$/);
    });

    it("uses the fallback instead of the request URL when the server sends no message", async () => {
      failingEndpoint("/api/integrations/int-1", "PUT", 500);
      const { updateIntegration } = useIntegrations();
      await expect(updateIntegration("int-1", { name: "x" })).rejects.toThrow(/^Failed to update integration$/);
    });
  });

  describe("integrations awaiting re-authorization", () => {
    const cleanups: (() => void)[] = [];

    afterEach(() => {
      cleanups.splice(0).forEach(cleanup => cleanup());
    });

    it("creates no browser service on update but still registers the sync", async () => {
      const flagged = { ...mockIntegrations[0]!, settings: { needsReauth: true } };
      const registered: unknown[] = [];
      cleanups.push(
        registerEndpoint("/api/integrations/int-1", { method: "PUT", handler: () => flagged }),
        registerEndpoint("/api/sync/register", {
          method: "POST",
          handler: async (event) => {
            registered.push((await readBody<Integration>(event)).id);
            return { success: true };
          },
        }),
      );
      integrationServicesMap.set("int-1", {});

      const { updateIntegration } = useIntegrations();
      await updateIntegration("int-1", { name: "Renamed" });

      expect(mockCreateIntegrationService).not.toHaveBeenCalled();
      expect(integrationServicesMap.has("int-1")).toBe(false);
      expect(registered).toEqual(["int-1"]);
    });
  });

  describe("getIntegrationLabel", () => {
    it("returns the name and id for a known integration", () => {
      const { getIntegrationLabel } = useIntegrations();
      expect(getIntegrationLabel("int-1")).toBe("Test Integration (int-1)");
    });

    it("falls back to the id for an unknown integration", () => {
      const { getIntegrationLabel } = useIntegrations();
      expect(getIntegrationLabel("missing")).toBe("missing");
    });
  });
});

describe("useShiftsData", () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup());
    clearNuxtData();
  });

  it("loads rotations and assignments for the integration", async () => {
    cleanups.push(
      registerEndpoint("/api/integrations/int-shifts/shifts/rotations", () => [{ id: "rot-1" }]),
      registerEndpoint("/api/integrations/int-shifts/shifts/assignments", () => [{ id: "asg-1" }]),
    );

    const { rotations, assignments } = useShiftsData("int-shifts", { server: false });
    await Promise.all([rotations, assignments]);

    expect(rotations.data.value).toEqual([{ id: "rot-1" }]);
    expect(assignments.data.value).toEqual([{ id: "asg-1" }]);
  });

  it("does not fetch when immediate is false", async () => {
    const handler = vi.fn(() => []);
    cleanups.push(
      registerEndpoint("/api/integrations/int-idle/shifts/rotations", handler),
      registerEndpoint("/api/integrations/int-idle/shifts/assignments", handler),
    );

    const { rotations } = useShiftsData("int-idle", { server: false, immediate: false });
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(handler).not.toHaveBeenCalled();
    expect(rotations.data.value).toBeUndefined();
  });

  it("exposes fetch failures through error", async () => {
    cleanups.push(
      registerEndpoint("/api/integrations/int-bad/shifts/rotations", () => {
        throw createError({ statusCode: 500, statusMessage: "boom" });
      }),
      registerEndpoint("/api/integrations/int-bad/shifts/assignments", () => []),
    );

    const { rotations, assignments } = useShiftsData("int-bad", { server: false });
    await Promise.all([rotations, assignments]);

    expect(rotations.error.value).toBeTruthy();
    expect(assignments.error.value).toBeFalsy();
  });
});

describe("generateUniqueName", () => {
  it("returns the base name when it is free", () => {
    expect(generateUniqueName("iCal", ["Google"])).toBe("iCal");
  });

  it("appends (2) when the base name is taken", () => {
    expect(generateUniqueName("2-2-2", ["2-2-2"])).toBe("2-2-2 (2)");
  });

  it("fills the first gap", () => {
    expect(generateUniqueName("X", ["X", "X (3)"])).toBe("X (2)");
  });

  it("skips existing numbered duplicates", () => {
    expect(generateUniqueName("X", ["X", "X (2)", "X (3)"])).toBe("X (4)");
  });
});
