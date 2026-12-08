import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConsola = {
  warn: vi.fn(),
  error: vi.fn(),
};

vi.mock("consola", () => ({
  default: mockConsola,
}));

const mockFactory = vi.fn();
const getServiceFactoriesMock = vi.fn();

vi.mock("~/integrations/integrationConfig", () => ({
  getServiceFactories: () => getServiceFactoriesMock(),
  integrationConfigs: [{ service: "iCal", label: "iCal", types: [{ type: "calendar", syncInterval: 10, capabilities: ["get_events"] }] }],
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createIntegrationService", () => {
  it("returns service from matching factory and calls factory with expected args", async () => {
    const mockService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      validate: vi.fn().mockResolvedValue(true),
      getStatus: vi.fn().mockResolvedValue({ isConnected: true, lastChecked: new Date() }),
    };
    getServiceFactoriesMock.mockReturnValue([
      {
        key: "iCal",
        factory: mockFactory,
      },
    ]);
    mockFactory.mockResolvedValue(mockService);

    const { createIntegrationService } = await import("~/types/integrations");
    const integration = {
      id: "int-1",
      name: "iCal",
      types: ["calendar"],
      service: "iCal",
      enabled: true,
      apiKey: "key",
      baseUrl: "https://example.com",
      icon: null,
      settings: { url: "https://cal.example.com" },
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await createIntegrationService(integration);

    expect(result).toBe(mockService);
    expect(mockFactory).toHaveBeenCalledWith(
      "int-1",
      "key",
      "https://example.com",
      { url: "https://cal.example.com" },
      ["calendar"],
    );
  });

  it("returns null and warns when no factory matches", async () => {
    getServiceFactoriesMock.mockReturnValue([
      { key: "google", factory: vi.fn() },
    ]);

    const { createIntegrationService } = await import("~/types/integrations");
    const integration = {
      id: "int-1",
      name: "Unknown",
      types: ["calendar"],
      service: "unknown",
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await createIntegrationService(integration);

    expect(result).toBeNull();
    expect(mockConsola.warn).toHaveBeenCalledWith(
      "No service factory found for integration service: unknown",
    );
  });

  it("returns null and errors when factory throws synchronously", async () => {
    const err = new Error("Factory failed");
    getServiceFactoriesMock.mockReturnValue([
      {
        key: "iCal",
        factory: vi.fn(() => { throw err; }),
      },
    ]);

    const { createIntegrationService } = await import("~/types/integrations");
    const integration = {
      id: "int-1",
      name: "iCal",
      types: ["calendar"],
      service: "iCal",
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await createIntegrationService(integration);

    expect(result).toBeNull();
    expect(mockConsola.error).toHaveBeenCalledWith(
      "Failed to create integration service for iCal:",
      err,
    );
  });
});

describe("integration type helpers", () => {
  const mealieConfig = {
    service: "mealie",
    label: "Mealie",
    types: [
      { type: "shopping" as const, syncInterval: 5, capabilities: ["add_items", "edit_items"] },
      { type: "meal" as const, syncInterval: 10, capabilities: ["get_meals", "edit_items"] },
    ],
    settingsFields: [],
    icon: "",
    dialogFields: [],
  };

  it("returns the union of capabilities without duplicates", async () => {
    const { getIntegrationCapabilities } = await import("~/types/integrations");

    expect(getIntegrationCapabilities(mealieConfig)).toEqual(["add_items", "edit_items", "get_meals"]);
  });

  it("returns only capabilities for the requested types", async () => {
    const { getIntegrationCapabilities } = await import("~/types/integrations");

    expect(getIntegrationCapabilities(mealieConfig, ["meal"])).toEqual(["get_meals", "edit_items"]);
    expect(getIntegrationCapabilities(undefined, ["meal"])).toEqual([]);
  });

  it("validates types against the service config", async () => {
    const { isValidIntegrationTypes } = await import("~/types/integrations");

    expect(isValidIntegrationTypes(mealieConfig, ["shopping", "meal"])).toBe(true);
    expect(isValidIntegrationTypes(mealieConfig, ["calendar"])).toBe(false);
    expect(isValidIntegrationTypes(mealieConfig, [])).toBe(false);
    expect(isValidIntegrationTypes(mealieConfig, "meal")).toBe(false);
  });

  it("formats integrations as name and id for logs", async () => {
    const { formatIntegrationLabel } = await import("~/types/integrations");

    expect(formatIntegrationLabel({ id: "int-1", name: "Mealie" })).toBe("Mealie (int-1)");
  });

  it("reports missing required settings fields including nested settings", async () => {
    const { getMissingRequiredFields } = await import("~/types/integrations");
    const googleConfig = {
      ...mealieConfig,
      service: "google",
      settingsFields: [
        { key: "name", label: "Name", type: "text" as const, required: true },
        { key: "clientId", label: "Client ID", type: "text" as const, required: true },
        { key: "clientSecret", label: "Client Secret", type: "password" as const, required: true },
      ],
    };

    expect(getMissingRequiredFields(googleConfig, {
      name: "Google",
      settings: { clientId: "cid" },
    })).toEqual(["Client Secret"]);

    expect(getMissingRequiredFields(googleConfig, {
      name: "Google",
      settings: { clientId: "cid", clientSecret: "secret" },
    })).toEqual([]);
  });

  it("detects integrations that need re-authorization", async () => {
    const { integrationNeedsReauth } = await import("~/types/integrations");

    expect(integrationNeedsReauth({ settings: { needsReauth: true } })).toBe(true);
    expect(integrationNeedsReauth({ settings: { needsReauth: false } })).toBe(false);
    expect(integrationNeedsReauth({ settings: {} })).toBe(false);
    expect(integrationNeedsReauth({ settings: null })).toBe(false);
    expect(integrationNeedsReauth(null)).toBe(false);
    expect(integrationNeedsReauth(undefined)).toBe(false);
  });

  it("detects icon names versus icon URLs", async () => {
    const { isIconName } = await import("~/types/integrations");

    expect(isIconName("i-lucide-calendar")).toBe(true);
    expect(isIconName("https://example.com/icon.svg")).toBe(false);
    expect(isIconName(null)).toBe(false);
  });

  it("returns labels and icons for known and unknown types", async () => {
    const { getIntegrationTypeIcon, getIntegrationTypeLabel, integrationTypes } = await import("~/types/integrations");

    expect(getIntegrationTypeLabel("meal")).toBe(integrationTypes.meal.label);
    expect(getIntegrationTypeIcon("meal")).toBe(integrationTypes.meal.icon);
    expect(getIntegrationTypeLabel("custom")).toBe("Custom");
    expect(getIntegrationTypeIcon("custom")).toBe("i-lucide-plug");
  });
});

describe("OAuth error codes", () => {
  it("recognizes only known codes", async () => {
    const { isOAuthErrorCode } = await import("~/types/integrations");
    expect(isOAuthErrorCode("access_denied")).toBe(true);
    expect(isOAuthErrorCode("state_mismatch")).toBe(true);
    expect(isOAuthErrorCode("Call this number")).toBe(false);
    expect(isOAuthErrorCode("toString")).toBe(false);
    expect(isOAuthErrorCode(["access_denied"])).toBe(false);
    expect(isOAuthErrorCode(undefined)).toBe(false);
  });

  it("maps known codes to fixed messages and everything else to the generic message", async () => {
    const { getOAuthErrorMessage, OAUTH_ERROR_MESSAGES } = await import("~/types/integrations");
    expect(getOAuthErrorMessage("access_denied")).toBe(OAUTH_ERROR_MESSAGES.access_denied);
    expect(getOAuthErrorMessage("Call this number")).toBe(OAUTH_ERROR_MESSAGES.authorization_failed);
    expect(getOAuthErrorMessage(["state_mismatch"])).toBe(OAUTH_ERROR_MESSAGES.authorization_failed);
    expect(getOAuthErrorMessage(42)).toBe(OAUTH_ERROR_MESSAGES.authorization_failed);
  });
});

describe("getMealSyncWindow", () => {
  it("derives month boundaries in the application timezone, not the host timezone", async () => {
    const { getMealSyncWindow } = await import("~/types/integrations");
    const now = new Date("2026-12-01T00:30:00Z");

    expect(getMealSyncWindow(now, "UTC")).toEqual({
      start: "2026-11-01",
      end: "2027-03-31",
    });
    expect(getMealSyncWindow(now, "America/Chicago")).toEqual({
      start: "2026-10-01",
      end: "2027-02-28",
    });
  });
});
