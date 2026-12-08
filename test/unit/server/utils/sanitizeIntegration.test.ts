import { describe, expect, it } from "vitest";

import { preserveServerOnlySettings, sanitizeIntegration, sanitizeSettings } from "../../../../server/utils/sanitizeIntegration";

import type { Integration } from "@prisma/client";

describe("sanitizeIntegration", () => {
  const createBaseIntegration = (overrides = {}): Integration => ({
    id: "integration-1",
    name: "Test Integration",
    types: ["calendar"],
    service: "ical",
    enabled: true,
    apiKey: "test-key",
    baseUrl: "https://example.com",
    icon: null,
    settings: {},
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Integration);

  describe("sanitizeSettings", () => {
    it("returns settings as-is when not an object", () => {
      expect(sanitizeSettings(null)).toBe(null);
      expect(sanitizeSettings(undefined)).toBe(undefined);
      expect(sanitizeSettings("string")).toBe("string");
      expect(sanitizeSettings(123)).toBe(123);
    });

    it("removes clientSecret from settings", () => {
      const settings = {
        clientSecret: "secret-123",
        otherSetting: "value",
      };

      const sanitized = sanitizeSettings(settings);

      expect(sanitized).not.toHaveProperty("clientSecret");
      expect(sanitized).toHaveProperty("otherSetting", "value");
    });

    it("removes OAuth access token fields from settings", () => {
      const sanitized = sanitizeSettings({
        accessToken: "access-123",
        tokenExpiry: 1234567890,
        oauthAttemptId: "attempt-123",
        clientId: "client-id",
        needsReauth: false,
      });

      expect(sanitized).not.toHaveProperty("accessToken");
      expect(sanitized).not.toHaveProperty("tokenExpiry");
      expect(sanitized).not.toHaveProperty("oauthAttemptId");
      expect(sanitized).toHaveProperty("clientId", "client-id");
      expect(sanitized).toHaveProperty("needsReauth", false);
    });

    it("handles empty objects", () => {
      const sanitized = sanitizeSettings({});
      expect(sanitized).toEqual({});
    });
  });

  describe("preserveServerOnlySettings", () => {
    it("keeps stored server-only values missing from the update", () => {
      const preserved = preserveServerOnlySettings(
        { calendars: [] },
        { clientSecret: "secret-123", accessToken: "access-123", tokenExpiry: 1234567890, oauthAttemptId: "attempt-123", calendars: [{ id: "a" }] },
      );

      expect(preserved).toEqual({
        calendars: [],
        clientSecret: "secret-123",
        accessToken: "access-123",
        tokenExpiry: 1234567890,
        oauthAttemptId: "attempt-123",
      });
    });

    it("prefers clientSecret values provided in the update", () => {
      const preserved = preserveServerOnlySettings(
        { clientSecret: "new-secret" },
        { clientSecret: "old-secret" },
      );

      expect(preserved).toEqual({ clientSecret: "new-secret" });
    });

    it("ignores client-supplied accessToken and tokenExpiry", () => {
      const preserved = preserveServerOnlySettings(
        {
          calendars: [{ id: "a" }],
          accessToken: "client-forged-token",
          tokenExpiry: 9999999999999,
          oauthAttemptId: "client-forged-attempt",
        },
        {
          accessToken: "access-123",
          tokenExpiry: 1234567890,
          oauthAttemptId: "attempt-123",
          clientSecret: "secret-123",
        },
      );

      expect(preserved).toEqual({
        calendars: [{ id: "a" }],
        accessToken: "access-123",
        tokenExpiry: 1234567890,
        oauthAttemptId: "attempt-123",
        clientSecret: "secret-123",
      });
    });

    it("preserves stored accessToken when the client sends an empty string", () => {
      const preserved = preserveServerOnlySettings(
        { accessToken: "", tokenExpiry: 0 },
        { accessToken: "access-123", tokenExpiry: 1234567890 },
      );

      expect(preserved.accessToken).toBe("access-123");
      expect(preserved.tokenExpiry).toBe(1234567890);
    });

    it("handles missing current settings", () => {
      expect(preserveServerOnlySettings({ a: 1, accessToken: "forged" }, null)).toEqual({ a: 1 });
    });
  });

  describe("sanitizeIntegration", () => {
    it("returns integration without sensitive fields", () => {
      const integration = createBaseIntegration({
        settings: {
          clientSecret: "secret-123",
          apiKey: "key-123",
        },
      });

      const sanitized = sanitizeIntegration(integration);

      expect(sanitized).not.toHaveProperty("apiKey");
      expect(sanitized.settings).not.toHaveProperty("clientSecret");
      expect(sanitized).toHaveProperty("id", integration.id);
      expect(sanitized).toHaveProperty("name", integration.name);
      expect(sanitized).toHaveProperty("types", integration.types);
    });

    it("handles integration with null settings", () => {
      const integration = createBaseIntegration({
        settings: null,
      });

      const sanitized = sanitizeIntegration(integration);

      expect(sanitized.settings).toBe(null);
    });
  });
});
