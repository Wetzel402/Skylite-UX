import type { H3Event } from "h3";

import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { createIntegration } from "~~/test/nuxt/mocks/integration";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "~/lib/__mocks__/prisma";

const { defineEventHandler, getQuery } = useH3TestUtils();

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
    getCookie: vi.fn(),
    deleteCookie: vi.fn(),
    sendRedirect: vi.fn(),
  };
});

vi.mock("googleapis", () => ({
  google: {
    auth: {
      OAuth2: vi.fn(),
    },
  },
}));

import { deleteCookie, getCookie, sendRedirect } from "h3";
import {
  beginGoogleOAuthAttempt,
  clearGoogleOAuthAttempts,
  hasGoogleOAuthAttempt,
  saveGoogleOAuthAttempt,
  takeGoogleOAuthAttempt,
} from "~~/server/integrations/google_calendar";
import handler from "~~/server/api/integrations/google_calendar/callback.get";

vi.mock("~/lib/prisma");

const NONCE = "nonce-123";
const STATE_COOKIE = `google_oauth_state_${NONCE}`;
const INTEGRATION_ID = "integration-1";
const REDIRECT_URI = "http://localhost:3000/callback";

describe("GET /api/integrations/google_calendar/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearGoogleOAuthAttempts();
    saveGoogleOAuthAttempt(NONCE, {
      integrationId: INTEGRATION_ID,
      redirectUri: REDIRECT_URI,
    });
    vi.mocked(getCookie).mockImplementation((_event, name) => (name === STATE_COOKIE ? NONCE : undefined));
  });

  const createBaseIntegration = () => createIntegration({
    name: "Google Calendar",
    service: "google" as const,
    apiKey: null,
    settings: {
      clientId: "client-id",
      clientSecret: "client-secret",
      needsReauth: true,
      oauthAttemptId: NONCE,
    },
  });

  const createState = (overrides: Record<string, unknown> = {}) => JSON.stringify({
    integrationId: INTEGRATION_ID,
    redirectUri: REDIRECT_URI,
    nonce: NONCE,
    ...overrides,
  });

  const createCallbackEvent = (state: string) => createMockH3Event({
    method: "GET",
    query: {
      code: "auth-code-123",
      state,
    },
  });

  const mockGetToken = async (getToken: ReturnType<typeof vi.fn>) => {
    const { google } = await import("googleapis");
    vi.mocked(google.auth.OAuth2).mockImplementation(function () { return { getToken } as never; });
  };

  describe("authentication", () => {
    it("stores tokens on the integration and opens setup", async () => {
      const mockIntegration = createBaseIntegration();
      await mockGetToken(vi.fn().mockResolvedValue({
        tokens: {
          refresh_token: "new-refresh-token",
          access_token: "new-access-token",
          expiry_date: Date.now() + 3600000,
        },
      }));

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue({
        ...mockIntegration,
        id: "integration-1",
        apiKey: "new-refresh-token",
      } as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(prisma.integration.findFirst).toHaveBeenCalledWith({
        where: {
          id: "integration-1",
          types: { has: "calendar" },
          service: "google",
        },
      });
      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          apiKey: "new-refresh-token",
          settings: {
            clientId: "client-id",
            clientSecret: "client-secret",
            accessToken: "new-access-token",
            tokenExpiry: expect.any(Number),
            needsReauth: undefined,
          },
        },
      });
      expect(prisma.integration.update.mock.calls[0]?.[0]?.data?.settings).not.toHaveProperty("oauthAttemptId");
      expect(prisma.integration.create).not.toHaveBeenCalled();
      expect(deleteCookie).toHaveBeenCalledWith(event, STATE_COOKIE, { path: "/api/integrations/google_calendar/callback" });
      expect(sendRedirect).toHaveBeenCalledWith(event, `/settings?openSetup=integration-1`);
    });

    it("keeps calendar selections saved while the token exchange is pending", async () => {
      const selectionX = [{ id: "primary", enabled: true }];
      const selectionY = [
        { id: "primary", enabled: true },
        { id: "team@example.com", enabled: true },
      ];
      const initialIntegration = {
        ...createBaseIntegration(),
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          needsReauth: true,
          oauthAttemptId: NONCE,
          calendars: selectionX,
        },
      };
      const updatedIntegration = {
        ...initialIntegration,
        settings: {
          ...initialIntegration.settings,
          calendars: selectionY,
        },
      };

      let resolveGetToken: ((value: unknown) => void) | undefined;
      const getTokenDeferred = new Promise((resolve) => {
        resolveGetToken = resolve;
      });
      const getToken = vi.fn(() => getTokenDeferred);
      await mockGetToken(getToken);

      prisma.integration.findFirst.mockResolvedValue(initialIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(initialIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue({
        ...updatedIntegration,
        id: "integration-1",
        apiKey: "new-refresh-token",
      } as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createCallbackEvent(createState());
      const pending = handler(event);
      await vi.waitFor(() => expect(getToken).toHaveBeenCalled());

      prisma.integration.findUnique.mockResolvedValue(updatedIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      resolveGetToken?.({
        tokens: {
          refresh_token: "new-refresh-token",
          access_token: "new-access-token",
          expiry_date: 1234567890,
        },
      });
      await pending;

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          apiKey: "new-refresh-token",
          settings: {
            clientId: "client-id",
            clientSecret: "client-secret",
            needsReauth: undefined,
            calendars: selectionY,
            accessToken: "new-access-token",
            tokenExpiry: 1234567890,
          },
        },
      });
      expect(prisma.integration.update.mock.calls[0]?.[0]?.data?.settings).not.toHaveProperty("oauthAttemptId");
      expect(sendRedirect).toHaveBeenCalledWith(event, `/settings?openSetup=integration-1`);
    });

    it("rejects an OAuth completion that has been superseded", async () => {
      const olderAttempt = createBaseIntegration();
      const newerAttempt = createIntegration({
        name: "Google Calendar",
        service: "google" as const,
        apiKey: "refresh-token-from-newer-attempt",
        settings: {
          clientId: "client-id",
          clientSecret: "client-secret",
          oauthAttemptId: "nonce-newer",
          accessToken: "access-token-from-newer-attempt",
          tokenExpiry: 999,
        },
      });

      let resolveGetToken: ((value: unknown) => void) | undefined;
      const getTokenDeferred = new Promise((resolve) => {
        resolveGetToken = resolve;
      });
      const getToken = vi.fn(() => getTokenDeferred);
      await mockGetToken(getToken);

      prisma.integration.findFirst.mockResolvedValue(olderAttempt as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(olderAttempt as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createCallbackEvent(createState());
      const pending = handler(event);
      await vi.waitFor(() => expect(getToken).toHaveBeenCalled());

      prisma.integration.findUnique.mockResolvedValue(newerAttempt as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      resolveGetToken?.({
        tokens: {
          refresh_token: "refresh-token-from-older-attempt",
          access_token: "access-token-from-older-attempt",
          expiry_date: 1234567890,
        },
      });
      await pending;

      expect(prisma.integration.update).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=attempt_superseded");
    });

    it("rejects the exchange when client credentials change during getToken", async () => {
      const clientA = createBaseIntegration();
      const clientB = createIntegration({
        name: "Google Calendar",
        service: "google" as const,
        apiKey: null,
        settings: {
          clientId: "client-id-b",
          clientSecret: "client-secret-b",
          needsReauth: true,
          calendars: [{ id: "primary", enabled: true }],
        },
      });

      let resolveGetToken: ((value: unknown) => void) | undefined;
      const getTokenDeferred = new Promise((resolve) => {
        resolveGetToken = resolve;
      });
      const getToken = vi.fn(() => getTokenDeferred);
      await mockGetToken(getToken);

      prisma.integration.findFirst.mockResolvedValue(clientA as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(clientA as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      const event = createCallbackEvent(createState());
      const pending = handler(event);
      await vi.waitFor(() => expect(getToken).toHaveBeenCalled());

      prisma.integration.findUnique.mockResolvedValue(clientB as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      resolveGetToken?.({
        tokens: {
          refresh_token: "refresh-token-from-client-a",
          access_token: "access-token-from-client-a",
          expiry_date: 1234567890,
        },
      });
      await pending;

      expect(prisma.integration.update).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=credentials_changed");
    });
  });

  describe("state verification", () => {
    it("rejects when the nonce does not match the cookie", async () => {
      const event = createCallbackEvent(createState({ nonce: "forged" }));
      await handler(event);

      expect(deleteCookie).not.toHaveBeenCalled();
      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=state_mismatch");
    });

    it("rejects when the state cookie is missing", async () => {
      vi.mocked(getCookie).mockReturnValue(undefined);

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(deleteCookie).not.toHaveBeenCalled();
      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=state_mismatch");
    });

    it("rejects when state has no nonce", async () => {
      const event = createCallbackEvent(createState({ nonce: undefined }));
      await handler(event);

      expect(deleteCookie).not.toHaveBeenCalled();
      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=state_mismatch");
    });

    it("consumes only the matching attempt when multiple OAuth cookies exist", async () => {
      const otherNonce = "nonce-other";
      saveGoogleOAuthAttempt(otherNonce, {
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });
      vi.mocked(getCookie).mockImplementation((_event, name) => {
        if (name === STATE_COOKIE)
          return NONCE;
        if (name === `google_oauth_state_${otherNonce}`)
          return otherNonce;
        return undefined;
      });

      await mockGetToken(vi.fn().mockResolvedValue({
        tokens: {
          refresh_token: "new-refresh-token",
          access_token: "new-access-token",
          expiry_date: Date.now() + 3600000,
        },
      }));
      const mockIntegration = createBaseIntegration();
      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue({
        ...mockIntegration,
        id: "integration-1",
        apiKey: "new-refresh-token",
      } as Awaited<ReturnType<typeof prisma.integration.update>>);

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(deleteCookie).toHaveBeenCalledWith(event, STATE_COOKIE, { path: "/api/integrations/google_calendar/callback" });
      expect(deleteCookie).not.toHaveBeenCalledWith(
        event,
        `google_oauth_state_${otherNonce}`,
        expect.anything(),
      );
      expect(takeGoogleOAuthAttempt(otherNonce)).toEqual({
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });
      expect(sendRedirect).toHaveBeenCalledWith(event, `/settings?openSetup=integration-1`);
    });
  });

  describe("OAuth error handling", () => {
    it("consumes the cookie and redirects when denial state matches", async () => {
      const event = createMockH3Event({
        method: "GET",
        query: {
          error: "access_denied",
          state: createState(),
        },
      });

      await handler(event);

      expect(deleteCookie).toHaveBeenCalledWith(event, STATE_COOKIE, { path: "/api/integrations/google_calendar/callback" });
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=access_denied");
    });

    it("keeps the cookie when denial state does not match", async () => {
      const event = createMockH3Event({
        method: "GET",
        query: {
          error: "access_denied",
          state: createState({ nonce: "old-nonce" }),
        },
      });

      await handler(event);

      expect(deleteCookie).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=access_denied");
    });

    it("maps unknown provider errors to authorization_failed", async () => {
      const event = createMockH3Event({
        method: "GET",
        query: {
          error: "<script>alert(1)</script>",
          state: createState(),
        },
      });

      await handler(event);

      expect(deleteCookie).toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=authorization_failed");
    });
  });

  describe("error handling", () => {
    it("redirects with invalid_request when code is missing", async () => {
      const event = createMockH3Event({
        method: "GET",
        query: {
          state: createState(),
        },
      });

      await handler(event);

      expect(deleteCookie).toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=invalid_request");
    });

    it("redirects with invalid_request when state is missing", async () => {
      const event = createMockH3Event({
        method: "GET",
        query: {
          code: "auth-code-123",
        },
      });

      await handler(event);

      expect(deleteCookie).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=invalid_request");
    });

    it("redirects with invalid_request and no parser text when state JSON is invalid", async () => {
      const event = createCallbackEvent("invalid-json");
      await handler(event);

      expect(deleteCookie).not.toHaveBeenCalled();
      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=invalid_request");
      expect(vi.mocked(sendRedirect).mock.calls[0]![1]).not.toMatch(/JSON|token/i);
    });

    it("redirects with invalid_request when state JSON is not an object", async () => {
      const event = createCallbackEvent("null");
      await handler(event);

      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=invalid_request");
    });

    it("rejects when state integrationId does not match the stored attempt", async () => {
      const event = createCallbackEvent(createState({ integrationId: "other-integration" }));
      await handler(event);

      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=state_mismatch");
    });

    it("rejects when state redirectUri does not match the stored attempt", async () => {
      const event = createCallbackEvent(createState({ redirectUri: "https://evil.example/callback" }));
      await handler(event);

      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=state_mismatch");
    });

    it("rejects when the server-side OAuth attempt is missing", async () => {
      clearGoogleOAuthAttempts();
      const event = createCallbackEvent(createState());
      await handler(event);

      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=state_mismatch");
    });

    it("redirects with error when integration not found", async () => {
      prisma.integration.findFirst.mockResolvedValue(null);

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=integration_not_found");
    });

    it("redirects with error when clientId is missing in integration settings", async () => {
      prisma.integration.findFirst.mockResolvedValue({
        ...createBaseIntegration(),
        settings: {},
      } as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=missing_credentials");
    });

    it("redirects with error when clientSecret is missing in integration settings", async () => {
      prisma.integration.findFirst.mockResolvedValue({
        ...createBaseIntegration(),
        settings: { clientId: "client-id" },
      } as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=missing_credentials");
    });

    it("redirects with error when no refresh token received", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      await mockGetToken(vi.fn().mockResolvedValue({
        tokens: {
          access_token: "access-token",
          expiry_date: Date.now() + 3600000,
        },
      }));

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(prisma.integration.update).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=no_refresh_token");
    });

    it("redirects with token_exchange_failed when the token exchange rejects", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      await mockGetToken(vi.fn().mockRejectedValue(new Error("Invalid grant")));

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(prisma.integration.update).not.toHaveBeenCalled();
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=token_exchange_failed");
    });

    it("redirects with authorization_failed when saving the tokens fails", async () => {
      const mockIntegration = createBaseIntegration();
      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockRejectedValue(new Error("Database unavailable"));
      const expiryDate = Date.now() + 3600000;
      await mockGetToken(vi.fn().mockResolvedValue({
        tokens: {
          refresh_token: "new-refresh-token",
          access_token: "new-access-token",
          expiry_date: expiryDate,
        },
      }));

      const event = createCallbackEvent(createState());
      await handler(event);

      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: "integration-1" },
        data: {
          apiKey: "new-refresh-token",
          settings: {
            clientId: "client-id",
            clientSecret: "client-secret",
            accessToken: "new-access-token",
            tokenExpiry: expiryDate,
            needsReauth: undefined,
          },
        },
      });
      expect(prisma.integration.update.mock.calls[0]?.[0]?.data?.settings).not.toHaveProperty("oauthAttemptId");
      expect(sendRedirect).toHaveBeenCalledWith(event, "/settings?error=authorization_failed");
    });
  });

  describe("OAuth attempt store", () => {
    it("removes expired attempts when a later attempt is saved", () => {
      vi.useFakeTimers();
      try {
        saveGoogleOAuthAttempt("expired-nonce", {
          integrationId: INTEGRATION_ID,
          redirectUri: REDIRECT_URI,
        });
        vi.advanceTimersByTime(600_001);
        saveGoogleOAuthAttempt("fresh-nonce", {
          integrationId: INTEGRATION_ID,
          redirectUri: REDIRECT_URI,
        });

        expect(hasGoogleOAuthAttempt("expired-nonce")).toBe(false);
        expect(hasGoogleOAuthAttempt("fresh-nonce")).toBe(true);
        expect(takeGoogleOAuthAttempt("expired-nonce")).toBeNull();
        expect(takeGoogleOAuthAttempt("fresh-nonce")).toEqual({
          integrationId: INTEGRATION_ID,
          redirectUri: REDIRECT_URI,
        });
      }
      finally {
        vi.useRealTimers();
      }
    });

    it("keeps live attempts single-use", () => {
      expect(takeGoogleOAuthAttempt(NONCE)).toEqual({
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });
      expect(takeGoogleOAuthAttempt(NONCE)).toBeNull();
    });

    it("registers an attempt only after the database update succeeds", async () => {
      clearGoogleOAuthAttempts();
      const mockIntegration = createBaseIntegration();
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.update>>);

      const started = await beginGoogleOAuthAttempt(NONCE, {
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });

      expect(started).toEqual({ clientId: "client-id" });
      expect(takeGoogleOAuthAttempt(NONCE)).toEqual({
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });
    });

    it("registers the attempt against the locked client credentials", async () => {
      clearGoogleOAuthAttempts();
      const replacedCredentials = createIntegration({
        name: "Google Calendar",
        service: "google" as const,
        apiKey: null,
        settings: {
          clientId: "client-id-b",
          clientSecret: "client-secret-b",
        },
      });
      prisma.integration.findUnique.mockResolvedValue(replacedCredentials as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockResolvedValue(replacedCredentials as Awaited<ReturnType<typeof prisma.integration.update>>);

      const started = await beginGoogleOAuthAttempt(NONCE, {
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });

      expect(started).toEqual({ clientId: "client-id-b" });
      expect(prisma.integration.update).toHaveBeenCalledWith({
        where: { id: INTEGRATION_ID },
        data: {
          settings: {
            clientId: "client-id-b",
            clientSecret: "client-secret-b",
            oauthAttemptId: NONCE,
          },
        },
      });
      expect(takeGoogleOAuthAttempt(NONCE)).toEqual({
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });
    });

    it("does not register an attempt when the database update fails", async () => {
      clearGoogleOAuthAttempts();
      const mockIntegration = createBaseIntegration();
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      prisma.integration.update.mockRejectedValue(new Error("Database unavailable"));

      await expect(beginGoogleOAuthAttempt(NONCE, {
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      })).rejects.toThrow("Database unavailable");

      expect(takeGoogleOAuthAttempt(NONCE)).toBeNull();
    });

    it("does not register an attempt when the client ID is missing under the lock", async () => {
      clearGoogleOAuthAttempts();
      const mockIntegration = createIntegration({
        name: "Google Calendar",
        service: "google" as const,
        apiKey: null,
        settings: {
          clientSecret: "client-secret",
        },
      });
      prisma.integration.findUnique.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

      await expect(beginGoogleOAuthAttempt(NONCE, {
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      })).rejects.toMatchObject({
        statusCode: 400,
        message: "Google client ID is required to start OAuth",
      });

      expect(prisma.integration.update).not.toHaveBeenCalled();
      expect(takeGoogleOAuthAttempt(NONCE)).toBeNull();
    });

    it("does not register an attempt when the integration is missing", async () => {
      clearGoogleOAuthAttempts();
      prisma.integration.findUnique.mockResolvedValue(null);

      const result = await beginGoogleOAuthAttempt(NONCE, {
        integrationId: INTEGRATION_ID,
        redirectUri: REDIRECT_URI,
      });

      expect(result).toBeUndefined();
      expect(prisma.integration.update).not.toHaveBeenCalled();
      expect(takeGoogleOAuthAttempt(NONCE)).toBeNull();
    });
  });
});
