import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "~/lib/__mocks__/prisma";
import type { IntegrationConfig } from "~/types/integrations";

import { createIntegrationService, integrationRegistry } from "~/types/integrations";

const { defineEventHandler } = useH3TestUtils();

import handler from "~~/server/api/integrations/index.post";

vi.mock("~/lib/prisma");
vi.mock("~/types/integrations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/types/integrations")>();
  return {
    ...actual,
    createIntegrationService: vi.fn(),
    integrationRegistry: new Map(),
  };
});

describe("pOST /api/integrations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Clear integration registry to prevent state leakage
    vi.mocked(integrationRegistry).clear();
  });

  const createIntegrationConfig = (overrides: Partial<IntegrationConfig> = {}): IntegrationConfig => ({
    service: "ical",
    label: "iCal",
    types: [{ type: "calendar", syncInterval: 10, capabilities: ["get_events"] }],
    settingsFields: [
      { key: "baseUrl", label: "URL", type: "url", required: true },
    ],
    icon: "",
    dialogFields: [],
    ...overrides,
  });

  const createBaseRequestBody = () => ({
    name: `Test Integration ${Date.now()}`,
    types: ["calendar"],
    service: "ical",
    enabled: true,
  });

  describe("creates integration successfully", () => {
    it("creates integration with API key", async () => {
      const requestBody = {
        ...createBaseRequestBody(),
        apiKey: "test-api-key",
        baseUrl: "https://example.com",
      };

      const mockIntegrationConfig = createIntegrationConfig({
      settingsFields: [
        { key: "apiKey", label: "API Key", type: "password" as const, required: true },
        { key: "baseUrl", label: "Base URL", type: "url" as const, required: true },
      ],
      });

      vi.mocked(integrationRegistry).set("ical", mockIntegrationConfig);

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(true),
        getStatus: vi.fn().mockResolvedValue({ error: null }),
      };

      vi.mocked(createIntegrationService).mockResolvedValue(
        mockService as never,
      );

      const mockCreatedIntegration = {
        id: "integration-123",
        ...requestBody,
        apiKey: requestBody.apiKey || null,
        baseUrl: requestBody.baseUrl || null,
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      prisma.integration.create.mockResolvedValue(mockCreatedIntegration as Awaited<ReturnType<typeof prisma.integration.create>>);

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      const response = await handler(event);

      expect(createIntegrationService).toHaveBeenCalled();
      expect(mockService.testConnection).toHaveBeenCalled();
      expect(prisma.integration.create).toHaveBeenCalled();

      expect(response).toHaveProperty("id");
      expect(response.name).toBe(requestBody.name);
    });
  });

  describe("error handling", () => {
    it("throws 400 when integration type is unsupported", async () => {
      const requestBody = createBaseRequestBody();

      vi.mocked(integrationRegistry).clear();

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 400 when types are not supported by the service", async () => {
      vi.mocked(integrationRegistry).set("ical", {
        service: "ical",
        label: "iCal",
        types: [{ type: "calendar" as const, syncInterval: 10, capabilities: ["get_events"] }],
        settingsFields: [],
        icon: "",
        dialogFields: [],
      });

      const event = createMockH3Event({
        method: "POST",
        body: { ...createBaseRequestBody(), types: ["calendar", "meal"] },
      });

      await expect(handler(event)).rejects.toThrow("Invalid integration types");
      expect(prisma.integration.create).not.toHaveBeenCalled();
    });

    it("throws 400 when types are empty", async () => {
      vi.mocked(integrationRegistry).set("ical", {
        service: "ical",
        label: "iCal",
        types: [{ type: "calendar" as const, syncInterval: 10, capabilities: ["get_events"] }],
        settingsFields: [],
        icon: "",
        dialogFields: [],
      });

      const event = createMockH3Event({
        method: "POST",
        body: { ...createBaseRequestBody(), types: [] },
      });

      await expect(handler(event)).rejects.toThrow("Invalid integration types");
      expect(prisma.integration.create).not.toHaveBeenCalled();
    });

    it("throws 400 when required fields are missing", async () => {
      const requestBody = {
        ...createBaseRequestBody(),
      };

      const mockIntegrationConfig = createIntegrationConfig({
      settingsFields: [
        { key: "apiKey", label: "API Key", type: "password" as const, required: true },
      ],
      });

      vi.mocked(integrationRegistry).set("ical", mockIntegrationConfig);

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("handles database errors", async () => {
      const requestBody = {
        ...createBaseRequestBody(),
        apiKey: "test-key",
        baseUrl: "https://example.com",
      };

      const mockIntegrationConfig = createIntegrationConfig({
      settingsFields: [],
      });

      vi.mocked(integrationRegistry).set("ical", mockIntegrationConfig);

      prisma.integration.create.mockRejectedValue(
        new Error("Invalid `prisma.integration.create()` invocation"),
      );

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 500, message: "Failed to create integration" });
    });

    it("throws 400 Unsupported integration service when createIntegrationService returns null", async () => {
      const requestBody = {
        ...createBaseRequestBody(),
        baseUrl: "https://example.com/cal.ics",
      };

      const mockIntegrationConfig = createIntegrationConfig();

      vi.mocked(integrationRegistry).set("ical", mockIntegrationConfig);
      vi.mocked(createIntegrationService).mockResolvedValue(null as never);

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      await expect(handler(event)).rejects.toThrow("Unsupported integration service");
      expect(prisma.integration.create).not.toHaveBeenCalled();
    });

    it("throws 400 Connection test failed when testConnection returns false", async () => {
      const requestBody = {
        ...createBaseRequestBody(),
        baseUrl: "https://example.com/cal.ics",
      };

      const mockIntegrationConfig = createIntegrationConfig();

      vi.mocked(integrationRegistry).set("ical", mockIntegrationConfig);

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(false),
        getStatus: vi.fn().mockResolvedValue({ error: "Invalid URL" }),
      };
      vi.mocked(createIntegrationService).mockResolvedValue(mockService as never);

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      await expect(handler(event)).rejects.toThrow("Connection test failed");
      expect(prisma.integration.create).not.toHaveBeenCalled();
    });
  });

  describe("webcal URL normalization", () => {
    it("normalizes webcal:// to http:// when creating iCal integration", async () => {
      const requestBody = {
        ...createBaseRequestBody(),
        baseUrl: "webcal://example.com/cal.ics",
      };

      const mockIntegrationConfig = createIntegrationConfig();

      vi.mocked(integrationRegistry).set("ical", mockIntegrationConfig);

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(true),
        getStatus: vi.fn().mockResolvedValue({ error: null }),
      };
      vi.mocked(createIntegrationService).mockResolvedValue(mockService as never);

      const mockCreatedIntegration = {
        id: "integration-123",
        ...requestBody,
        apiKey: null,
        baseUrl: "http://example.com/cal.ics",
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prisma.integration.create.mockResolvedValue(mockCreatedIntegration as Awaited<ReturnType<typeof prisma.integration.create>>);

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      await handler(event);

      expect(prisma.integration.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            baseUrl: "http://example.com/cal.ics",
          }),
        }),
      );
    });

    it("normalizes webcals:// to https:// when creating iCal integration", async () => {
      const requestBody = {
        ...createBaseRequestBody(),
        baseUrl: "webcals://example.com/cal.ics",
      };

      const mockIntegrationConfig = createIntegrationConfig();

      vi.mocked(integrationRegistry).set("ical", mockIntegrationConfig);

      const mockService = {
        testConnection: vi.fn().mockResolvedValue(true),
        getStatus: vi.fn().mockResolvedValue({ error: null }),
      };
      vi.mocked(createIntegrationService).mockResolvedValue(mockService as never);

      const mockCreatedIntegration = {
        id: "integration-123",
        ...requestBody,
        apiKey: null,
        baseUrl: "https://example.com/cal.ics",
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prisma.integration.create.mockResolvedValue(mockCreatedIntegration as Awaited<ReturnType<typeof prisma.integration.create>>);

      const event = createMockH3Event({
        method: "POST",
        body: requestBody,
      });

      await handler(event);

      expect(prisma.integration.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            baseUrl: "https://example.com/cal.ics",
          }),
        }),
      );
    });
  });
});
