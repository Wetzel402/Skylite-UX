import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";

import type { Integration } from "~/types/database";

vi.mock("consola", () => ({
  consola: {
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const testDate = new Date("2026-01-26T12:00:00Z");

const {
  mockUseIntegrations,
  integrationsRef,
  getServiceMap,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue");
  const intRef = ref([]);
  const serviceMap = new Map<string, object>();

  const useIntegrationsMock = () => ({
    integrations: intRef,
    getService: vi.fn((id: string) => serviceMap.get(id) ?? null),
    getIntegrationLabel: (id: string) => id,
    getIntegrationsByType: (type: string) =>
      intRef.value.filter((i: Integration) => i.enabled && i.types.includes(type)),
  });

  return {
    mockUseIntegrations: useIntegrationsMock,
    integrationsRef: intRef,
    getServiceMap: () => serviceMap,
  };
});

mockNuxtImport("useIntegrations", () => mockUseIntegrations);

import { useCalendarIntegrations } from "../../../../app/composables/useCalendarIntegrations";

describe("useCalendarIntegrations", () => {
  const mockCalendarIntegration: Integration = {
    id: "int-cal-1",
    name: "Test Calendar",
    types: ["calendar"],
    service: "ical",
    apiKey: null,
    baseUrl: null,
    icon: null,
    enabled: true,
    settings: null,
    createdAt: testDate,
    updatedAt: testDate,
  };

  const mockShoppingIntegration: Integration = {
    id: "int-shop-1",
    name: "Test Shopping",
    types: ["shopping"],
    service: "mealie",
    apiKey: null,
    baseUrl: null,
    icon: null,
    enabled: true,
    settings: null,
    createdAt: testDate,
    updatedAt: testDate,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    integrationsRef.value = [mockCalendarIntegration, mockShoppingIntegration];
    getServiceMap().clear();
  });

  it("should filter calendar integrations by type and enabled", () => {
    const { calendarIntegrations } = useCalendarIntegrations();
    expect(calendarIntegrations.value).toHaveLength(1);
    expect(calendarIntegrations.value[0]!.id).toBe("int-cal-1");
    expect(calendarIntegrations.value[0]!.types).toContain("calendar");
  });

  it("should return empty calendar integrations when none are calendar type", () => {
    integrationsRef.value = [mockShoppingIntegration];
    const { calendarIntegrations } = useCalendarIntegrations();
    expect(calendarIntegrations.value).toHaveLength(0);
  });

  it("should exclude disabled integrations from calendarIntegrations", () => {
    integrationsRef.value = [{ ...mockCalendarIntegration, enabled: false }];
    const { calendarIntegrations } = useCalendarIntegrations();
    expect(calendarIntegrations.value).toHaveLength(0);
  });

  describe("getCalendarAccessRole", () => {
    it("should return null when integration not found", () => {
      const { getCalendarAccessRole } = useCalendarIntegrations();
      expect(getCalendarAccessRole("missing", "cal1")).toBeNull();
    });

    it("should return accessRole from settings.calendars when present", () => {
      const withCalendars = {
        ...mockCalendarIntegration,
        settings: {
          calendars: [
            { id: "cal1", name: "Cal", enabled: true, accessRole: "write" as const },
          ],
        },
      };
      integrationsRef.value = [withCalendars];
      const { getCalendarAccessRole } = useCalendarIntegrations();
      expect(getCalendarAccessRole("int-cal-1", "cal1")).toBe("write");
    });

    it("should return read when accessRole is read", () => {
      const withCalendars = {
        ...mockCalendarIntegration,
        settings: {
          calendars: [
            { id: "cal1", name: "Cal", enabled: true, accessRole: "read" as const },
          ],
        },
      };
      integrationsRef.value = [withCalendars];
      const { getCalendarAccessRole } = useCalendarIntegrations();
      expect(getCalendarAccessRole("int-cal-1", "cal1")).toBe("read");
    });
  });

  describe("service methods", () => {
    it("updateCalendarEvent throws when service not found", async () => {
      const { updateCalendarEvent } = useCalendarIntegrations();
      await expect(
        updateCalendarEvent("missing", "e1", { title: "x" }),
      ).rejects.toThrow("Integration service not found");
    });

    it("updateCalendarEvent throws when service has no updateEvent", async () => {
      getServiceMap().set("int-cal-1", { getEvents: async () => [] });
      const { updateCalendarEvent } = useCalendarIntegrations();
      await expect(
        updateCalendarEvent("int-cal-1", "e1", { title: "x" }),
      ).rejects.toThrow("does not support updating");
    });

    it("updateCalendarEvent succeeds when service has updateEvent", async () => {
      const updated = {
        id: "e1",
        title: "Updated",
        start: testDate,
        end: testDate,
      };
      getServiceMap().set("int-cal-1", {
        getEvents: async () => [],
        updateEvent: vi.fn().mockResolvedValue(updated),
      });
      const { updateCalendarEvent } = useCalendarIntegrations();
      const result = await updateCalendarEvent("int-cal-1", "e1", {
        title: "Updated",
      });
      expect(result).toEqual(updated);
    });

    it("getCalendarEvent throws when service not found", async () => {
      const { getCalendarEvent } = useCalendarIntegrations();
      await expect(getCalendarEvent("missing", "e1")).rejects.toThrow(
        "Integration service not found",
      );
    });

    it("getCalendarEvent throws when service has no getEvent", async () => {
      getServiceMap().set("int-cal-1", { getEvents: async () => [] });
      const { getCalendarEvent } = useCalendarIntegrations();
      await expect(getCalendarEvent("int-cal-1", "e1")).rejects.toThrow(
        "does not support fetching individual events",
      );
    });

    it("deleteCalendarEvent throws when service not found", async () => {
      const { deleteCalendarEvent } = useCalendarIntegrations();
      await expect(deleteCalendarEvent("missing", "e1")).rejects.toThrow(
        "Integration service not found",
      );
    });

    it("deleteCalendarEvent throws when service has no deleteEvent", async () => {
      getServiceMap().set("int-cal-1", { getEvents: async () => [] });
      const { deleteCalendarEvent } = useCalendarIntegrations();
      await expect(deleteCalendarEvent("int-cal-1", "e1")).rejects.toThrow(
        "does not support deleting",
      );
    });

    it("addCalendarEvent throws when service not found", async () => {
      const { addCalendarEvent } = useCalendarIntegrations();
      await expect(
        addCalendarEvent("missing", "cal1", { title: "x" }),
      ).rejects.toThrow("Integration service not found");
    });

    it("addCalendarEvent throws when service has no addEvent", async () => {
      getServiceMap().set("int-cal-1", { getEvents: async () => [] });
      const { addCalendarEvent } = useCalendarIntegrations();
      await expect(
        addCalendarEvent("int-cal-1", "cal1", { title: "x" }),
      ).rejects.toThrow("does not support adding");
    });
  });
});
