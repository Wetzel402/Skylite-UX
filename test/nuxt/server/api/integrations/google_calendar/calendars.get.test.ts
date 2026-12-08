import type { H3Event } from "h3";

import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { createIntegration } from "~~/test/nuxt/mocks/integration";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "~/lib/__mocks__/prisma";
import { GoogleCalendarServerService } from "~~/server/integrations/google_calendar/client";
import { isApiError } from "~/types/errors";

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

import handler from "~~/server/api/integrations/google_calendar/calendars.get";

vi.mock("~/lib/prisma");
vi.mock("~~/server/integrations/google_calendar/client", async importOriginal => ({
  ...await importOriginal<typeof import("~~/server/integrations/google_calendar/client")>(),
  GoogleCalendarServerService: vi.fn(),
}));
vi.mock("~/types/errors", () => ({
  isApiError: vi.fn((error: unknown) => {
    return typeof error === "object" && error !== null && "code" in error;
  }),
}));

describe("gET /api/integrations/google_calendar/calendars", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createBaseIntegration = (overrides = {}) => createIntegration({
    name: "Google Calendar",
    service: "google" as const,
    apiKey: "refresh-token",
    settings: {
      clientId: "client-id",
      clientSecret: "client-secret",
      accessToken: "access-token",
      tokenExpiry: Date.now() + 3600000,
    },
    ...overrides,
  });

  describe("lists calendars successfully", () => {
    it("returns list of calendars", async () => {
      const mockIntegration = createBaseIntegration();
      const mockCalendars = [
        { id: "primary", summary: "Primary Calendar", accessRole: "owner" },
        { id: "cal-1", summary: "Work Calendar", accessRole: "reader" },
      ];

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.update>>);

      const mockService = {
        listCalendars: vi.fn().mockResolvedValue(mockCalendars),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });

      const event = createMockH3Event({
        method: "GET",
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
      expect(mockService.listCalendars).toHaveBeenCalled();
      expect(response).toEqual({ calendars: mockCalendars });
    });
  });

  describe("error handling", () => {
    it("throws 400 when integrationId is missing", async () => {
      const event = createMockH3Event({
        method: "GET",
        query: {},
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 400 when integrationId is 'temp'", async () => {
      const event = createMockH3Event({
        method: "GET",
        query: { integrationId: "temp" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 404 when integration not found", async () => {
      prisma.integration.findFirst.mockResolvedValue(null);

      const event = createMockH3Event({
        method: "GET",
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
        method: "GET",
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 400 when clientId is missing", async () => {
      const mockIntegration = {
        ...createBaseIntegration(),
        settings: {},
      };

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createMockH3Event({
        method: "GET",
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("marks for reauth on 401 Invalid Credentials without clearing the refresh token", async () => {
      const mockIntegration = createBaseIntegration();
      const settings = mockIntegration.settings as { accessToken?: string; tokenExpiry?: number };

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.update>>);

      const mockService = {
        listCalendars: vi.fn().mockRejectedValue({ code: 401, message: "Invalid Credentials" }),
        getAccessCredentialVersion: () => ({
          accessToken: settings.accessToken ?? null,
          tokenExpiry: settings.tokenExpiry ?? null,
        }),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });
      vi.mocked(isApiError).mockReturnValue(true);

      const event = createMockH3Event({
        method: "GET",
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 401,
        message: "Google Calendar authentication expired. Please re-authorize in Settings.",
      });

      expect(mockService.listCalendars).toHaveBeenCalled();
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

    it("does not mark refreshed access credentials as expired", async () => {
      const failingIntegration = createBaseIntegration({
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-A",
          tokenExpiry: 1000,
        },
      });
      const refreshedIntegration = createBaseIntegration({
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-B",
          tokenExpiry: 2000,
        },
      });

      prisma.integration.findFirst.mockResolvedValue(failingIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(refreshedIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const mockService = {
        listCalendars: vi.fn().mockRejectedValue({ code: 401, message: "Invalid Credentials" }),
        getAccessCredentialVersion: () => ({
          accessToken: "access-token-A",
          tokenExpiry: 1000,
        }),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });
      vi.mocked(isApiError).mockReturnValue(true);

      const event = createMockH3Event({
        method: "GET",
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({
        code: 401,
        message: "Invalid Credentials",
      });
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("marks for reauth when the refresh token is revoked", async () => {
      const mockIntegration = createBaseIntegration();
      const settings = mockIntegration.settings as { accessToken?: string; tokenExpiry?: number };

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.update>>);

      const authError = {
        message: "invalid_grant",
        response: { data: { error: "invalid_grant", error_description: "Token has been expired or revoked." } },
      };

      const mockService = {
        listCalendars: vi.fn().mockRejectedValue(authError),
        getAccessCredentialVersion: () => ({
          accessToken: settings.accessToken ?? null,
          tokenExpiry: settings.tokenExpiry ?? null,
        }),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });
      vi.mocked(isApiError).mockReturnValue(true);

      const event = createMockH3Event({
        method: "GET",
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toThrow();

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          apiKey: null,
          settings: expect.objectContaining({
            needsReauth: true,
          }),
        },
      });
    });

    it("preserves a newer refresh token when a stale invalid_grant arrives", async () => {
      const tokenA = createBaseIntegration();
      const tokenB = createBaseIntegration({
        apiKey: "refresh-token-B",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-B",
        },
      });
      const settingsA = tokenA.settings as { accessToken?: string; tokenExpiry?: number };

      prisma.integration.findFirst.mockResolvedValue(tokenA as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(tokenB as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const authError = {
        message: "invalid_grant",
        response: { data: { error: "invalid_grant", error_description: "Token has been expired or revoked." } },
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () {
        return {
          listCalendars: vi.fn().mockRejectedValue(authError),
          getAccessCredentialVersion: () => ({
            accessToken: settingsA.accessToken ?? null,
            tokenExpiry: settingsA.tokenExpiry ?? null,
          }),
        } as never;
      });
      vi.mocked(isApiError).mockReturnValue(true);

      const event = createMockH3Event({
        method: "GET",
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toEqual(authError);
      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("handles service errors", async () => {
      const mockIntegration = createBaseIntegration();

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const mockService = {
        listCalendars: vi.fn().mockRejectedValue(new Error("Service error")),
        getAccessCredentialVersion: () => ({
          accessToken: "access-token",
          tokenExpiry: null,
        }),
      };

      vi.mocked(GoogleCalendarServerService).mockImplementation(function () { return mockService as never; });
      vi.mocked(isApiError).mockReturnValue(false);

      const event = createMockH3Event({
        method: "GET",
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toThrow();
    });
  });

  describe("token refresh settings writes", () => {
    it("skips a delayed refresh when the stored refresh token no longer matches", async () => {
      const { createGoogleCalendarService } = await import("~~/server/integrations/google_calendar");

      let onTokenRefresh: ((integrationId: string, accessToken: string, expiry: number) => Promise<void>) | undefined;
      let capturedRefreshToken: string | undefined;
      vi.mocked(GoogleCalendarServerService).mockImplementation(function (
        _clientId,
        _clientSecret,
        refreshToken,
        _accessToken,
        _expiry,
        _integrationId,
        tokenRefresh,
      ) {
        capturedRefreshToken = refreshToken;
        onTokenRefresh = tokenRefresh;
        return {} as never;
      });

      const grantA = createBaseIntegration({
        apiKey: "refresh-token-A",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-A",
          tokenExpiry: 1,
        },
      });
      const grantB = createBaseIntegration({
        apiKey: "refresh-token-B",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-B",
          tokenExpiry: 2,
        },
      });

      createGoogleCalendarService(grantA);
      expect(capturedRefreshToken).toBe("refresh-token-A");
      expect(onTokenRefresh).toBeTypeOf("function");

      prisma.integration.findUnique.mockResolvedValue(grantB as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      await onTokenRefresh!("integration-1", "access-token-from-A", 999);

      expect(prisma.integration.update).not.toHaveBeenCalled();

      createGoogleCalendarService(grantB);
      expect(capturedRefreshToken).toBe("refresh-token-B");
    });

    it("saves a refreshed access token when the refresh token still matches", async () => {
      const { createGoogleCalendarService } = await import("~~/server/integrations/google_calendar");

      let onTokenRefresh: ((integrationId: string, accessToken: string, expiry: number) => Promise<void>) | undefined;
      vi.mocked(GoogleCalendarServerService).mockImplementation(function (
        _clientId,
        _clientSecret,
        _refreshToken,
        _accessToken,
        _expiry,
        _integrationId,
        tokenRefresh,
      ) {
        onTokenRefresh = tokenRefresh;
        return {} as never;
      });

      const grantA = createBaseIntegration({
        apiKey: "refresh-token-A",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-A",
          tokenExpiry: 1,
          needsReauth: true,
        },
      });

      prisma.integration.findUnique.mockResolvedValue(grantA as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      createGoogleCalendarService(grantA);
      expect(onTokenRefresh).toBeTypeOf("function");
      await onTokenRefresh!("integration-1", "access-token-A-refreshed", 999);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          settings: {
            clientId: "client-id",
            clientSecret: "client-secret",
            accessToken: "access-token-A-refreshed",
            tokenExpiry: 999,
            needsReauth: true,
          },
        },
      });
    });

    it("skips a delayed refresh when a newer access-token version is already stored", async () => {
      const { createGoogleCalendarService } = await import("~~/server/integrations/google_calendar");

      let onTokenRefresh: ((integrationId: string, accessToken: string, expiry: number) => Promise<void>) | undefined;
      vi.mocked(GoogleCalendarServerService).mockImplementation(function (
        _clientId,
        _clientSecret,
        _refreshToken,
        _accessToken,
        _expiry,
        _integrationId,
        tokenRefresh,
      ) {
        onTokenRefresh = tokenRefresh;
        return {} as never;
      });

      const grantA = createBaseIntegration({
        apiKey: "refresh-token-shared",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-base",
          tokenExpiry: 1,
        },
      });
      const grantAfterB = createBaseIntegration({
        apiKey: "refresh-token-shared",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-from-B",
          tokenExpiry: 2000,
        },
      });

      createGoogleCalendarService(grantA);
      expect(onTokenRefresh).toBeTypeOf("function");

      prisma.integration.findUnique.mockResolvedValue(grantAfterB as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      await onTokenRefresh!("integration-1", "access-token-from-A", 1000);

      expect(prisma.integration.update).not.toHaveBeenCalled();
    });

    it("saves a refresh that advances a newer stored access-token version", async () => {
      const { createGoogleCalendarService } = await import("~~/server/integrations/google_calendar");

      let onTokenRefresh: ((integrationId: string, accessToken: string, expiry: number) => Promise<void>) | undefined;
      vi.mocked(GoogleCalendarServerService).mockImplementation(function (
        _clientId,
        _clientSecret,
        _refreshToken,
        _accessToken,
        _expiry,
        _integrationId,
        tokenRefresh,
      ) {
        onTokenRefresh = tokenRefresh;
        return {} as never;
      });

      const grantA = createBaseIntegration({
        apiKey: "refresh-token-shared",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-base",
          tokenExpiry: 1,
        },
      });
      const grantAfterB = createBaseIntegration({
        apiKey: "refresh-token-shared",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          accessToken: "access-token-from-B",
          tokenExpiry: 2000,
        },
      });

      createGoogleCalendarService(grantA);
      expect(onTokenRefresh).toBeTypeOf("function");

      prisma.integration.findUnique.mockResolvedValue(grantAfterB as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      await onTokenRefresh!("integration-1", "access-token-from-A", 3000);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          settings: {
            clientId: "client-id",
            clientSecret: "client-secret",
            accessToken: "access-token-from-A",
            tokenExpiry: 3000,
          },
        },
      });
    });
  });
});
