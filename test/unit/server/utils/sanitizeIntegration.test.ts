import { describe, expect, it } from "vitest";

import {
  filterExistingUserIds,
  preserveServerOnlySettings,
  removeMissingUsersFromSettings,
  removeUserFromSettings,
  sanitizeIntegration,
  sanitizeSettings,
} from "../../../../server/utils/sanitizeIntegration";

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

  describe("removeUserFromSettings", () => {
    it("removes the user from top-level and calendar user lists", () => {
      const settings = {
        user: ["user-1", "user-2"],
        calendars: [
          { id: "cal-1", user: ["user-1"], useUserColors: true },
          { id: "cal-2", user: ["user-2"], useUserColors: true },
        ],
      };

      expect(removeUserFromSettings(settings, "user-1")).toEqual({
        user: ["user-2"],
        calendars: [
          { id: "cal-1", user: [], useUserColors: false },
          { id: "cal-2", user: ["user-2"], useUserColors: true },
        ],
      });
    });

    it("returns null when the user is not referenced", () => {
      expect(removeUserFromSettings({ user: ["user-2"] }, "user-1")).toBeNull();
      expect(removeUserFromSettings(null, "user-1")).toBeNull();
    });
  });

  describe("removeMissingUsersFromSettings", () => {
    it("removes user IDs that no longer exist", () => {
      const settings = {
        eventColor: "#aaa",
        user: ["ghost", "user-2"],
        useUserColors: true,
        calendars: [
          { id: "cal-1", user: ["ghost"], useUserColors: true },
          { id: "cal-2", user: ["user-2", "ghost"], useUserColors: true },
        ],
      };

      expect(removeMissingUsersFromSettings(settings, new Set(["user-2"]))).toEqual({
        eventColor: "#aaa",
        user: ["user-2"],
        useUserColors: true,
        calendars: [
          { id: "cal-1", user: [], useUserColors: false },
          { id: "cal-2", user: ["user-2"], useUserColors: true },
        ],
      });
    });

    it("returns null when all referenced users exist", () => {
      const settings = { user: ["user-1"], calendars: [{ id: "cal-1", user: ["user-2"] }] };
      expect(removeMissingUsersFromSettings(settings, new Set(["user-1", "user-2"]))).toBeNull();
    });

    it("removes every user ID when no users exist", () => {
      expect(removeMissingUsersFromSettings({ user: ["ghost"] }, new Set())).toEqual({
        user: [],
        useUserColors: false,
      });
    });

    it("ignores settings that are not objects and user values that are not arrays", () => {
      expect(removeMissingUsersFromSettings(null, new Set())).toBeNull();
      expect(removeMissingUsersFromSettings(["user-1"], new Set())).toBeNull();
      expect(removeMissingUsersFromSettings({ user: "ghost" }, new Set())).toBeNull();
    });

    it("is idempotent", () => {
      const cleaned = removeMissingUsersFromSettings({ user: ["ghost"] }, new Set());
      expect(cleaned).not.toBeNull();
      expect(removeMissingUsersFromSettings(cleaned, new Set())).toBeNull();
    });
  });

  describe("filterExistingUserIds", () => {
    it("keeps only existing user IDs", () => {
      expect(filterExistingUserIds(["ghost", "user-1"], new Set(["user-1"]))).toEqual(["user-1"]);
    });

    it("returns non-array values unchanged", () => {
      expect(filterExistingUserIds(undefined, new Set(["user-1"]))).toBeUndefined();
    });
  });
});
