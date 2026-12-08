import type { H3Event } from "h3";

import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { createIntegration } from "~~/test/nuxt/mocks/integration";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { describe, expect, it, vi, beforeEach } from "vitest";

import prisma from "~/lib/__mocks__/prisma";
import { GoogleCalendarServerService } from "~~/server/integrations/google_calendar/client";
import { expandRecurringEvents, parseRRuleString } from "~~/server/utils/rrule";

const { defineEventHandler } = useH3TestUtils();

vi.mock("h3", async () => {
  const actual = await vi.importActual("h3");
  return {
    ...actual,
    getQuery: vi.fn((event: H3Event) => {
      if (event?.context?.query) {
        return event.context.query;
      }
      return {};
    }),
  };
});

import handler from "~~/server/api/integrations/google_calendar/events/index.get";

vi.mock("~/lib/prisma");
vi.mock("~~/server/integrations/google_calendar/client", async importOriginal => ({
  ...await importOriginal<typeof import("~~/server/integrations/google_calendar/client")>(),
  GoogleCalendarServerService: vi.fn(),
}));
vi.mock("~~/server/utils/rrule", async importOriginal => ({
  ...await importOriginal<typeof import("~~/server/utils/rrule")>(),
  expandRecurringEvents: vi.fn((events) => events),
  parseRRuleString: vi.fn((rrule) => ({ freq: "DAILY", interval: 1 })),
}));

describe("gET /api/integrations/google_calendar/events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });


  const createBaseIntegration = () => createIntegration({
    name: "Google Calendar",
    service: "google" as const,
    apiKey: "refresh-token",
    settings: {
      clientId: "client-id",
      clientSecret: "client-secret",
      accessToken: "access-token",
      tokenExpiry: Date.now() + 3600000,
      calendars: [
        { id: "cal-1", enabled: true },
        { id: "cal-2", enabled: false },
      ],
    },
  });

  describe("fetches events successfully", () => {
    it("fetches and expands events from selected calendars", async () => {
      const mockIntegration = createBaseIntegration();

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const mockEvents = [
        {
          id: "event-1",
          summary: "Test Event",
          description: "Test Description",
          start: { dateTime: "2025-01-15T10:00:00Z" },
          end: { dateTime: "2025-01-15T11:00:00Z" },
          location: "Test Location",
          calendarId: "cal-1",
        },
      ];

      const mockService = {
        fetchEvents: vi.fn().mockResolvedValue(mockEvents),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });

      const event = createMockH3Event({
        query: { integrationId: "integration-1" },
      });

      const response = await handler(event);

      expect(prisma.integration.findFirst).toHaveBeenCalledWith({
        where: {
          id: "integration-1",
          types: { has: "calendar" },
          service: "google",
          enabled: true,
        },
      });

      expect(mockService.fetchEvents).toHaveBeenCalledWith(["cal-1"]);
      expect(expandRecurringEvents).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Date),
        expect.any(Date),
        "America/Chicago",
      );
      expect(response).toHaveProperty("events");
      expect(response).toHaveProperty("calendars");
    });

    it("returns empty array when no calendars are selected", async () => {
      const mockIntegration = {
        ...createBaseIntegration(),
        settings: {
          ...createBaseIntegration().settings,
          calendars: [
            { id: "cal-1", enabled: false },
            { id: "cal-2", enabled: false },
          ],
        },
      };

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createMockH3Event({
        query: { integrationId: "integration-1" },
      });

      const response = await handler(event);

      expect(response).toEqual({ events: [], calendars: [] });
    });

    it("drops cancelled events and events without a valid start", async () => {
      const mockIntegration = createBaseIntegration();
      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const mockService = {
        fetchEvents: vi.fn().mockResolvedValue([
          {
            id: "ok",
            summary: "Keep",
            start: { dateTime: "2026-12-07T17:00:00Z" },
            end: { dateTime: "2026-12-07T18:00:00Z" },
            status: "confirmed",
            calendarId: "cal-1",
          },
          {
            id: "ghost",
            summary: "",
            start: {},
            end: {},
            status: "confirmed",
            calendarId: "cal-1",
          },
          {
            id: "cancelled",
            summary: "Gone",
            start: { dateTime: "2026-12-07T19:00:00Z" },
            end: { dateTime: "2026-12-07T20:00:00Z" },
            status: "cancelled",
            calendarId: "cal-1",
          },
        ]),
      };
      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });

      const response = await handler(createMockH3Event({
        query: { integrationId: "integration-1" },
      }));

      expect(expandRecurringEvents).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            id: "ok",
            title: "Keep",
          }),
        ],
        expect.any(Date),
        expect.any(Date),
        "America/Chicago",
      );
      expect(response).toHaveProperty("events");
    });
  });

  describe("error handling", () => {
    it("throws 400 when integrationId is missing", async () => {
      const event = createMockH3Event({
        query: {},
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 400 when integrationId is 'temp'", async () => {
      const event = createMockH3Event({
        query: { integrationId: "temp" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 404 when integration not found", async () => {
      prisma.integration.findFirst.mockResolvedValue(null as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createMockH3Event({
        query: { integrationId: "nonexistent" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 400 when integration is not authenticated", async () => {
      const mockIntegration = {
        ...createBaseIntegration(),
        apiKey: null,
      };

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createMockH3Event({
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("marks for reauth on 401 Invalid Credentials without clearing the refresh token", async () => {
      const mockIntegration = createBaseIntegration();

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockIntegration);

      const settings = mockIntegration.settings as { accessToken?: string; tokenExpiry?: number };
      const mockService = {
        fetchEvents: vi.fn().mockRejectedValue({ code: 401, message: "Invalid Credentials" }),
        getAccessCredentialVersion: () => ({
          accessToken: settings.accessToken ?? null,
          tokenExpiry: settings.tokenExpiry ?? null,
        }),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });

      const event = createMockH3Event({
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 401,
        message: "Google Calendar authentication expired. Please re-authorize in Settings.",
      });

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          settings: expect.objectContaining({
            needsReauth: true,
          }),
        },
      });
      expect(prisma.integration.update).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ apiKey: null }),
        }),
      );
    });

    it("marks integration for reauth when the refresh token is revoked", async () => {
      const mockIntegration = createBaseIntegration();

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockIntegration);

      const settings = mockIntegration.settings as { accessToken?: string; tokenExpiry?: number };
      const mockService = {
        fetchEvents: vi.fn().mockRejectedValue({
          message: "invalid_grant",
          response: { data: { error: "invalid_grant", error_description: "Token has been expired or revoked." } },
        }),
        getAccessCredentialVersion: () => ({
          accessToken: settings.accessToken ?? null,
          tokenExpiry: settings.tokenExpiry ?? null,
        }),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });

      const event = createMockH3Event({
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 401 });

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: expect.objectContaining({
          apiKey: null,
          settings: expect.objectContaining({
            needsReauth: true,
          }),
        }),
      });
    });
  });
});
