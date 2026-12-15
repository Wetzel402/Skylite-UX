import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { createIntegration } from "~~/test/nuxt/mocks/integration";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import type { JsonObject } from "type-fest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "~/lib/__mocks__/prisma";

const { defineEventHandler } = useH3TestUtils();

const { integrationRegistry } = vi.hoisted(() => {
  const registry = new Map<string, { settingsFields: { key: string; label: string; required: boolean }[]; types: { type: string; syncInterval: number; capabilities: string[] }[] }>();
  return { integrationRegistry: registry };
});

import handler from "~~/server/api/integrations/[id].put";
import { createIntegrationService } from "~/types/integrations";

vi.mock("~/lib/prisma");
vi.mock("~/types/integrations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/types/integrations")>();
  return {
    ...actual,
    createIntegrationService: vi.fn(),
    integrationRegistry,
  };
});

describe("pUT /api/integrations/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    integrationRegistry.clear();
  });

  const createBaseIntegration = (overrides = {}) => createIntegration({
    apiKey: "existing-key",
    baseUrl: "https://example.com",
    ...overrides,
  });

  const setIcalConfig = (settingsFields = [{ key: "baseUrl", label: "URL", required: true }]) => {
    integrationRegistry.set("iCal", {
      settingsFields,
      types: [{ type: "calendar", syncInterval: 10, capabilities: ["get_events"] }],
    });
  };

  describe("updates integration successfully", () => {
    it("updates integration name", async () => {
      const currentIntegration = createBaseIntegration();
      const requestBody = {
        name: "Updated Name",
      };

      const mockUpdatedIntegration = {
        ...currentIntegration,
        name: requestBody.name,
      };

      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockUpdatedIntegration as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: requestBody,
      });

      const response = await handler(event);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          name: requestBody.name,
        },
      });
      expect(response.name).toBe(requestBody.name);
    });

    it("preserves clientSecret when updating settings", async () => {
      const currentIntegration = {
        ...createBaseIntegration(),
        settings: {
          clientSecret: "secret-123",
          otherSetting: "value",
        },
      };

      const requestBody = {
        settings: {
          otherSetting: "new-value",
        },
      };

      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const mockUpdatedIntegration = {
        ...currentIntegration,
        settings: {
          ...requestBody.settings,
          clientSecret: "secret-123",
        },
      };

      prisma.integration.update.mockResolvedValue(mockUpdatedIntegration as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: requestBody,
      });

      const response = await handler(event);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: expect.objectContaining({
          settings: expect.objectContaining({
            clientSecret: "secret-123",
          }),
        }),
      });
      
      expect(response.settings).not.toHaveProperty("clientSecret");
    });

    it("preserves OAuth access token fields when updating settings", async () => {
      const currentIntegration = {
        ...createBaseIntegration(),
        settings: {
          accessToken: "access-123",
          tokenExpiry: 1234567890,
          calendars: [],
        },
      };

      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { settings: { calendars: [{ id: "a" }] } },
      });

      const response = await handler(event);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: expect.objectContaining({
          settings: {
            calendars: [{ id: "a" }],
            accessToken: "access-123",
            tokenExpiry: 1234567890,
          },
        }),
      });
      expect(response.settings).not.toHaveProperty("accessToken");
      expect(response.settings).not.toHaveProperty("tokenExpiry");
    });

    it("keeps a token refreshed during the connection check instead of the pre-check snapshot", async () => {
      integrationRegistry.set("google", {
        settingsFields: [],
        types: [{ type: "calendar", syncInterval: 10, capabilities: ["oauth", "select_calendars"] }],
      });

      const withTokenA = {
        ...createBaseIntegration(),
        service: "google",
        settings: {
          accessToken: "token-A",
          tokenExpiry: 1,
          calendars: [],
        },
      };

      prisma.integration.findUnique
        .mockResolvedValueOnce(withTokenA as Awaited<ReturnType<typeof prisma.integration.findUnique>>)
        .mockResolvedValueOnce({
          ...withTokenA,
          settings: {
            accessToken: "token-B",
            tokenExpiry: 2,
            calendars: [],
          },
        } as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      prisma.integration.update.mockResolvedValue({
        ...withTokenA,
        settings: {
          calendars: [{ id: "a" }],
          accessToken: "token-B",
          tokenExpiry: 2,
        },
      } as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { settings: { calendars: [{ id: "a" }] } },
      });

      await handler(event);

      expect(prisma.$transaction).toHaveBeenCalled();
      expect(prisma.$executeRaw).toHaveBeenCalled();
      expect(prisma.integration.findUnique).toHaveBeenCalledTimes(2);
      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: expect.objectContaining({
          settings: {
            calendars: [{ id: "a" }],
            accessToken: "token-B",
            tokenExpiry: 2,
          },
        }),
      });
    });
  });

  describe("error handling", () => {
    it("throws 400 when id is missing", async () => {
      const event = createMockH3Event({
        method: "PUT",
        params: {},
        body: { name: "Updated Name" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 400 when settings is not a plain object", async () => {
      prisma.integration.findUnique.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      for (const settings of ["abc", null, [{ key: "value" }]]) {
        const event = createMockH3Event({
          method: "PUT",
          params: { id: "integration-1" },
          body: { settings },
        });

        await expect(handler(event)).rejects.toMatchObject({
          statusCode: 400,
          message: "Settings must be an object",
        });
      }
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("throws 404 when integration not found", async () => {
      prisma.integration.findUnique.mockResolvedValue(null as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "nonexistent" },
        body: { name: "Updated Name" },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 404, message: "Integration not found" });
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("hides database error details behind a generic message", async () => {
      prisma.integration.findUnique.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockRejectedValue(new Error("Invalid `prisma.integration.update()` invocation"));

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { name: "Updated Name" },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 500, message: "Failed to update integration" });
    });
  });

  describe("integrationConfig validation", () => {
    it("throws 400 Invalid integration types when types are not supported by the service", async () => {
      setIcalConfig([]);
      prisma.integration.findUnique.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["calendar", "meal"], service: "iCal" },
      });

      await expect(handler(event)).rejects.toThrow("Invalid integration types");
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("throws 400 when service differs from the stored integration", async () => {
      prisma.integration.findUnique.mockResolvedValue(createBaseIntegration({
        service: "google",
        types: ["calendar"],
      }) as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { service: "tandoor" },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        message: "Integration service cannot be changed",
      });
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("allows the same service value and name-only updates", async () => {
      const currentIntegration = createBaseIntegration({ service: "google", types: ["calendar"] });
      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue({
        ...currentIntegration,
        name: "Renamed",
      } as Awaited<ReturnType<typeof prisma.integration.update>>);

      const sameServiceEvent = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { service: "google", name: "Renamed" },
      });
      await expect(handler(sameServiceEvent)).resolves.toMatchObject({ name: "Renamed" });

      prisma.integration.update.mockClear();
      prisma.integration.update.mockResolvedValue({
        ...currentIntegration,
        name: "Name only",
      } as Awaited<ReturnType<typeof prisma.integration.update>>);

      const nameOnlyEvent = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { name: "Name only" },
      });
      await expect(handler(nameOnlyEvent)).resolves.toMatchObject({ name: "Name only" });
      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: { name: "Name only" },
      });
    });

    it("validates types against the stored service when service is omitted", async () => {
      integrationRegistry.set("mealie", {
        settingsFields: [],
        types: [
          { type: "shopping", syncInterval: 5, capabilities: ["add_items"] },
          { type: "meal", syncInterval: 10, capabilities: ["get_meals"] },
        ],
      });
      prisma.integration.findUnique.mockResolvedValue({ service: "mealie" } as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue({
        ...createBaseIntegration(),
        service: "mealie",
        types: ["meal"],
      } as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["meal"] },
      });

      const response = await handler(event);

      expect(prisma.integration.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ types: ["meal"] }),
      }));
      expect(response.types).toEqual(["meal"]);
    });

    it("throws 400 Missing required fields when config has required baseUrl and body omits it", async () => {
      setIcalConfig();

      const currentIntegration = {
        ...createBaseIntegration(),
        baseUrl: null,
      };
      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["calendar"], service: "iCal", settings: {} },
      });

      await expect(handler(event)).rejects.toThrow("Missing required fields");
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("throws 400 Connection test failed when non-OAuth and testConnection returns false", async () => {
      setIcalConfig();

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(false),
        getStatus: vi.fn().mockResolvedValue({ isConnected: false, lastChecked: new Date(), error: "Invalid URL" }),
      };
      vi.mocked(createIntegrationService).mockResolvedValue(mockService as unknown as Awaited<ReturnType<typeof createIntegrationService>>);

      const currentIntegration = createBaseIntegration();
      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["calendar"], service: "iCal", baseUrl: "https://example.com/cal.ics" },
      });

      await expect(handler(event)).rejects.toThrow("Connection test failed");
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("throws 400 Unsupported integration service when createIntegrationService returns null", async () => {
      setIcalConfig();

      vi.mocked(createIntegrationService).mockResolvedValue(null as unknown as Awaited<ReturnType<typeof createIntegrationService>>);

      const currentIntegration = createBaseIntegration();
      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["calendar"], service: "iCal", baseUrl: "https://example.com/cal.ics" },
      });

      await expect(handler(event)).rejects.toThrow("Unsupported integration service");
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("updates integration when non-OAuth and testConnection succeeds", async () => {
      setIcalConfig();

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(true),
        getStatus: vi.fn().mockResolvedValue({ isConnected: true, lastChecked: new Date() }),
      };
      vi.mocked(createIntegrationService).mockResolvedValue(mockService as unknown as Awaited<ReturnType<typeof createIntegrationService>>);

      const currentIntegration = createBaseIntegration();
      const mockUpdated = { ...currentIntegration, baseUrl: "https://example.com/cal.ics" };
      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockUpdated as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["calendar"], service: "iCal", baseUrl: "https://example.com/cal.ics" },
      });

      const response = await handler(event);

      expect(createIntegrationService).toHaveBeenCalled();
      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: expect.objectContaining({ baseUrl: "https://example.com/cal.ics" }),
      });
      expect(response.id).toBe("integration-1");
    });
  });

  describe("webcal URL normalization", () => {
    it("normalizes webcal:// to http:// when updating iCal integration", async () => {
      setIcalConfig();

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(true),
        getStatus: vi.fn().mockResolvedValue({ isConnected: true, lastChecked: new Date() }),
      };
      vi.mocked(createIntegrationService).mockResolvedValue(mockService as unknown as Awaited<ReturnType<typeof createIntegrationService>>);

      const currentIntegration = createBaseIntegration();
      const mockUpdated = { ...currentIntegration, baseUrl: "http://example.com/cal.ics" };
      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockUpdated as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["calendar"], service: "iCal", baseUrl: "webcal://example.com/cal.ics" },
      });

      await handler(event);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: expect.objectContaining({ baseUrl: "http://example.com/cal.ics" }),
      });
    });

    it("normalizes webcals:// to https:// when updating iCal integration", async () => {
      setIcalConfig();

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(true),
        getStatus: vi.fn().mockResolvedValue({ isConnected: true, lastChecked: new Date() }),
      };
      vi.mocked(createIntegrationService).mockResolvedValue(mockService as unknown as Awaited<ReturnType<typeof createIntegrationService>>);

      const currentIntegration = createBaseIntegration();
      const mockUpdated = { ...currentIntegration, baseUrl: "https://example.com/cal.ics" };
      prisma.integration.findUnique.mockResolvedValue(currentIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockUpdated as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createMockH3Event({
        method: "PUT",
        params: { id: "integration-1" },
        body: { types: ["calendar"], service: "iCal", baseUrl: "webcals://example.com/cal.ics" },
      });

      await handler(event);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: expect.objectContaining({ baseUrl: "https://example.com/cal.ics" }),
      });
    });
  });
});

describe("pUT /api/integrations/[id] deleted user cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    integrationRegistry.clear();
  });

  function mockIntegration(settings: JsonObject) {
    const integration = createIntegration({ settings });
    prisma.integration.findUnique.mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
    prisma.integration.update.mockImplementation((async (args: { data: Record<string, unknown> }) => ({
      ...integration,
      ...args.data,
    })) as never);
  }

  it("strips deleted user IDs from settings.user and settings.calendars[].user", async () => {
    mockIntegration({ user: ["ghost"] });
    prisma.user.findMany.mockResolvedValue([{ id: "user-2" }] as never);

    await handler(createMockH3Event({
      method: "PUT",
      params: { id: "integration-1" },
      body: {
        settings: {
          user: ["ghost", "user-2"],
          calendars: [
            { id: "cal-1", user: ["ghost"], useUserColors: true },
            { id: "cal-2", user: ["user-2"], useUserColors: true },
          ],
        },
      },
    }));

    expect(prisma.integration.update).toHaveBeenCalledWith({
      where: { id: "integration-1" },
      data: expect.objectContaining({
        settings: {
          user: ["user-2"],
          calendars: [
            { id: "cal-1", user: [], useUserColors: false },
            { id: "cal-2", user: ["user-2"], useUserColors: true },
          ],
        },
      }),
    });
  });

  it("keeps settings unchanged when every referenced user exists", async () => {
    mockIntegration({});
    prisma.user.findMany.mockResolvedValue([{ id: "user-1" }] as never);

    await handler(createMockH3Event({
      method: "PUT",
      params: { id: "integration-1" },
      body: { settings: { user: ["user-1"], useUserColors: true } },
    }));

    expect(prisma.integration.update).toHaveBeenCalledWith({
      where: { id: "integration-1" },
      data: expect.objectContaining({
        settings: { user: ["user-1"], useUserColors: true },
      }),
    });
  });
});
