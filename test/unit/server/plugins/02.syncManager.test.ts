import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import type { IntegrationConfig } from "../../../../app/types/integrations";

vi.mock("consola", () => ({
  consola: {
    start: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const mockIntegrationConfigs: IntegrationConfig[] = [
  {
    service: "iCal",
    label: "iCal",
    types: [{ type: "calendar", syncInterval: 10, capabilities: [] }],
    settingsFields: [],
    icon: "",
    dialogFields: [],
  },
  {
    service: "mealie",
    label: "Mealie",
    types: [
      { type: "shopping", syncInterval: 5, capabilities: [] },
      { type: "meal", syncInterval: 10, capabilities: [] },
    ],
    settingsFields: [],
    icon: "",
    dialogFields: [],
  },
  {
    service: "default",
    label: "Default",
    types: [{ type: "todo", syncInterval: 10, capabilities: [] }],
    settingsFields: [],
    icon: "",
    dialogFields: [],
  },
];

const mockService = {
  initialize: vi.fn().mockResolvedValue(undefined),
  getEvents: vi.fn().mockResolvedValue([]),
};

vi.mock("../../../../app/integrations/integrationConfig", () => ({
  integrationConfigs: mockIntegrationConfigs,
}));

vi.mock("../../../../app/lib/prisma", () => {
  const prisma = {
    user: {
      findMany: vi.fn(),
    },
    integration: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma)),
  };
  return { default: prisma };
});

vi.mock("../../../../app/types/integrations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../app/types/integrations")>();
  return {
    ...actual,
    createIntegrationService: vi.fn(),
    registerIntegration: vi.fn(),
  };
});

const createIntegrationServiceMock = vi.fn();

beforeEach(async () => {
  vi.clearAllMocks();
  const { createIntegrationService } = await import("../../../../app/types/integrations");
  vi.mocked(createIntegrationService).mockImplementation(createIntegrationServiceMock);
  const prisma = (await import("../../../../app/lib/prisma")).default;
  vi.mocked(prisma.integration.findUnique).mockReset();
  vi.mocked(prisma.integration.findUnique).mockResolvedValue(null);
});

afterEach(async () => {
  const { syncManager } = await import("../../../../server/plugins/02.syncManager");
  syncManager.clearAllSyncIntervals();
});

describe("setupIntegrationSync", () => {
  it("sets up sync when config and service exist", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-1",
      name: "Test",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);

    expect(createIntegrationServiceMock).toHaveBeenCalledWith(integration);
    expect(mockService.initialize).toHaveBeenCalled();
    expect(syncManager.getActiveSyncIntervals()).toContain("int-1");
  });

  it("performs immediate sync when performImmediateSync is true", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-2",
      name: "Test",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, true);

    expect(mockService.getEvents).toHaveBeenCalled();
    expect(syncManager.getActiveSyncIntervals()).toContain("int-2");
  });

  it("throws when no config matches", async () => {
    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-3",
      name: "Test",
      types: ["calendar"],
      service: "unknown" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await expect(setupIntegrationSync(integration, false)).rejects.toThrow(/No config found/);
    expect(createIntegrationServiceMock).not.toHaveBeenCalled();
    expect(syncManager.getActiveSyncIntervals()).not.toContain("int-3");
  });

  it("throws when createIntegrationService returns null", async () => {
    createIntegrationServiceMock.mockResolvedValue(null);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-4",
      name: "Test",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await expect(setupIntegrationSync(integration, false)).rejects.toThrow(/Failed to create service/);
    expect(syncManager.getActiveSyncIntervals()).not.toContain("int-4");
  });

  it("throws when service initialization fails before types start", async () => {
    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockRejectedValue(new Error("init failed")),
      getShoppingLists: vi.fn(),
      getMealPlans: vi.fn(),
    });

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-init-fail",
      name: "Mealie",
      types: ["shopping", "meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await expect(setupIntegrationSync(integration, true)).rejects.toThrow("init failed");
    expect(syncManager.getActiveSyncIntervals()).not.toContain("int-init-fail");
  });

  it("sets up one interval and emits one event per enabled type", async () => {
    const mockLists = [{ id: "list-1", name: "Groceries", items: [], itemCount: 0 }];
    const mockMeals = [{ id: "1", integrationId: "int-multi", date: "2026-01-02", entryType: "dinner", title: "Tacos", text: "", recipe: null }];
    const mealieService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: vi.fn().mockResolvedValue(mockLists),
      getMealPlans: vi.fn().mockResolvedValue(mockMeals),
    };
    createIntegrationServiceMock.mockResolvedValue(mealieService);

    const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];
    registerClient(event);

    const integration = {
      id: "int-multi",
      name: "Mealie",
      types: ["shopping", "meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, true);

    const syncIntervals = syncManager.getSyncIntervals();
    expect(syncIntervals.get("int-multi:shopping")?.integrationType).toBe("shopping");
    expect(syncIntervals.get("int-multi:meal")?.integrationType).toBe("meal");
    expect(syncManager.getActiveSyncIntervals()).toEqual(["int-multi"]);
    expect(createIntegrationServiceMock).toHaveBeenCalledTimes(1);

    const events = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
    expect(events.map(e => e.integrationType).sort()).toEqual(["meal", "shopping"]);
    expect(events.find(e => e.integrationType === "shopping")?.data).toEqual(mockLists);
    expect(events.find(e => e.integrationType === "meal")?.data).toEqual(mockMeals);

    syncManager.clearIntegrationSync("int-multi");
    expect(syncIntervals.has("int-multi:shopping")).toBe(false);
    expect(syncIntervals.has("int-multi:meal")).toBe(false);
    unregisterClient(event);
  });

  it("does not let the first scheduled tick supersede an in-flight immediate sync", async () => {
    vi.useFakeTimers();
    try {
      let resolveEvents: ((value: unknown) => void) | undefined;
      const eventsDeferred = new Promise((resolve) => {
        resolveEvents = resolve;
      });
      const getEvents = vi.fn(() => eventsDeferred);
      createIntegrationServiceMock.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        getEvents,
      });

      const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
      const writeMock = vi.fn();
      const event = {
        node: { res: { write: writeMock } },
        context: {},
      } as unknown as Parameters<typeof registerClient>[0];
      registerClient(event);

      const integration = {
        id: "int-immediate-flight",
        name: "Calendar",
        types: ["calendar"],
        service: "iCal" as const,
        enabled: true,
        apiKey: null,
        baseUrl: null,
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const setupPending = setupIntegrationSync(integration, true);
      await vi.waitFor(() => expect(getEvents).toHaveBeenCalledTimes(1));

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(getEvents).toHaveBeenCalledTimes(1);

      resolveEvents?.([{ id: "evt-1" }]);
      await expect(setupPending).resolves.toBe("ready");

      const events = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
      expect(events).toHaveLength(1);
      expect(events[0]?.data).toEqual([{ id: "evt-1" }]);
      expect(syncManager.getSyncIntervals().get("int-immediate-flight:calendar")?.lastEvent?.data).toEqual([{ id: "evt-1" }]);

      syncManager.clearIntegrationSync("int-immediate-flight");
      unregisterClient(event);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("installs every type timer before awaiting immediate sync", async () => {
    const shoppingLists = [{ id: "list-1", name: "Groceries", items: [], itemCount: 0 }];
    const mealLists = [{ id: "1", integrationId: "int-timer-first", date: "2026-01-02", entryType: "dinner", title: "Soup", text: "", recipe: null }];
    let resolveShopping: ((value: unknown) => void) | undefined;
    const shoppingDeferred = new Promise((resolve) => {
      resolveShopping = resolve;
    });
    const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
    let handlesAtFirstProviderCall: {
      shopping: ReturnType<typeof setInterval> | undefined;
      meal: ReturnType<typeof setInterval> | undefined;
    } | undefined;

    const captureHandlesAtFirstProviderCall = () => {
      if (handlesAtFirstProviderCall)
        return;
      const syncIntervals = syncManager.getSyncIntervals();
      handlesAtFirstProviderCall = {
        shopping: syncIntervals.get("int-timer-first:shopping")?.interval,
        meal: syncIntervals.get("int-timer-first:meal")?.interval,
      };
    };

    const getShoppingLists = vi.fn(() => {
      captureHandlesAtFirstProviderCall();
      return shoppingDeferred;
    });
    const getMealPlans = vi.fn(() => {
      captureHandlesAtFirstProviderCall();
      return Promise.resolve(mealLists);
    });

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists,
      getMealPlans,
    });

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];
    registerClient(event);

    const integration = {
      id: "int-timer-first",
      name: "Mealie",
      types: ["shopping", "meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const setupPending = setupIntegrationSync(integration, true);
    await vi.waitFor(() => expect(handlesAtFirstProviderCall).toBeDefined());
    expect(handlesAtFirstProviderCall?.shopping).toBeDefined();
    expect(handlesAtFirstProviderCall?.meal).toBeDefined();
    await vi.waitFor(() => expect(getShoppingLists).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(getMealPlans).toHaveBeenCalledTimes(1));

    await vi.waitFor(() => {
      const mealEvent = writeMock.mock.calls
        .map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")))
        .find(e => e.integrationType === "meal");
      expect(mealEvent?.data).toEqual(mealLists);
    });

    resolveShopping?.(shoppingLists);
    await setupPending;

    const events = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
    expect(events.find(e => e.integrationType === "shopping")?.data).toEqual(shoppingLists);
    expect(events.filter(e => e.integrationType === "meal")).toHaveLength(1);

    syncManager.clearIntegrationSync("int-timer-first");
    unregisterClient(event);
  });

  it("does not let a superseded setup install an orphaned feature timer", async () => {
    vi.useFakeTimers();

    try {
      const baselineTimers = vi.getTimerCount();
      let resolveShopping: ((value: unknown) => void) | undefined;
      const shoppingDeferred = new Promise((resolve) => {
        resolveShopping = resolve;
      });
      const mealLists = [{ id: "1", integrationId: "int-race", date: "2026-01-02", entryType: "dinner", title: "Soup", text: "", recipe: null }];
      const shoppingLists = [{ id: "list-1", name: "Groceries", items: [], itemCount: 0 }];
      const getShoppingLists = vi.fn(() => shoppingDeferred);
      const getMealPlans = vi.fn().mockResolvedValue(mealLists);
      const mealSyncCount = vi.fn();
      createIntegrationServiceMock.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        getShoppingLists,
        getMealPlans,
      });

      const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
      const integration = {
        id: "int-race",
        name: "Mealie",
        types: ["shopping", "meal"],
        service: "mealie" as const,
        enabled: true,
        apiKey: null,
        baseUrl: null,
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const setupA = setupIntegrationSync(integration, true);
      await vi.waitFor(() => expect(getShoppingLists).toHaveBeenCalledTimes(1));

      createIntegrationServiceMock.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        getShoppingLists: vi.fn().mockResolvedValue(shoppingLists),
        getMealPlans: vi.fn(async () => {
          mealSyncCount();
          return mealLists;
        }),
      });
      await setupIntegrationSync(integration, true);

      const syncIntervals = syncManager.getSyncIntervals();
      const shoppingHandle = syncIntervals.get("int-race:shopping")?.interval;
      const mealHandle = syncIntervals.get("int-race:meal")?.interval;
      expect(shoppingHandle).toBeDefined();
      expect(mealHandle).toBeDefined();

      resolveShopping?.(shoppingLists);
      await setupA;

      expect(syncIntervals.get("int-race:shopping")?.interval).toBe(shoppingHandle);
      expect(syncIntervals.get("int-race:meal")?.interval).toBe(mealHandle);
      expect(syncManager.getActiveSyncIntervals()).toEqual(["int-race"]);

      const mealSyncsAfterSetup = mealSyncCount.mock.calls.length;
      syncManager.clearIntegrationSync("int-race");
      expect(syncIntervals.has("int-race:shopping")).toBe(false);
      expect(syncIntervals.has("int-race:meal")).toBe(false);
      expect(vi.getTimerCount()).toBe(baselineTimers);

      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(mealSyncCount.mock.calls.length).toBe(mealSyncsAfterSetup);
      expect(vi.getTimerCount()).toBe(baselineTimers);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("returns superseded and transfers immediate sync to the winning setup", async () => {
    const lists = [{ id: "list-1", name: "Groceries", items: [], itemCount: 0 }];
    let resolveServiceA: ((value: unknown) => void) | undefined;
    const serviceADeferred = new Promise((resolve) => {
      resolveServiceA = resolve;
    });
    const getShoppingListsB = vi.fn().mockResolvedValue(lists);

    createIntegrationServiceMock.mockReturnValueOnce(serviceADeferred);

    const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];
    registerClient(event);

    const integration = {
      id: "int-supersede-immediate",
      name: "Mealie",
      types: ["shopping"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const setupA = setupIntegrationSync(integration, true);
    await vi.waitFor(() => expect(createIntegrationServiceMock).toHaveBeenCalledTimes(1));

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: getShoppingListsB,
    });
    await expect(setupIntegrationSync(integration, false)).resolves.toBe("ready");
    expect(getShoppingListsB).toHaveBeenCalledTimes(1);
    expect(writeMock).toHaveBeenCalledTimes(1);

    resolveServiceA?.({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: vi.fn().mockResolvedValue([{ id: "list-old", name: "Old", items: [], itemCount: 0 }]),
    });
    await expect(setupA).resolves.toBe("superseded");
    expect(writeMock).toHaveBeenCalledTimes(1);

    unregisterClient(event);
    syncManager.clearIntegrationSync("int-supersede-immediate", { dropPendingImmediate: true });
  });

  it("keeps immediate sync pending while a superseded setup's provider reads are still in flight", async () => {
    const listsA = [{ id: "list-a", name: "A", items: [], itemCount: 0 }];
    const listsB = [{ id: "list-b", name: "B", items: [], itemCount: 0 }];
    let resolveShoppingA: ((value: unknown) => void) | undefined;
    const shoppingADeferred = new Promise((resolve) => {
      resolveShoppingA = resolve;
    });
    const getShoppingListsA = vi.fn(() => shoppingADeferred);
    const getShoppingListsB = vi.fn().mockResolvedValue(listsB);

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: getShoppingListsA,
    });

    const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];
    registerClient(event);

    const integration = {
      id: "int-pending-inflight",
      name: "Mealie",
      types: ["shopping"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const setupA = setupIntegrationSync(integration, true);
    await vi.waitFor(() => expect(getShoppingListsA).toHaveBeenCalledTimes(1));

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: getShoppingListsB,
    });
    await expect(setupIntegrationSync(integration, false)).resolves.toBe("ready");
    expect(getShoppingListsB).toHaveBeenCalledTimes(1);

    const eventsAfterB = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
    expect(eventsAfterB).toHaveLength(1);
    expect(eventsAfterB[0].data).toEqual(listsB);

    resolveShoppingA?.(listsA);
    await expect(setupA).resolves.toBe("superseded");
    expect(writeMock).toHaveBeenCalledTimes(1);

    unregisterClient(event);
    syncManager.clearIntegrationSync("int-pending-inflight", { dropPendingImmediate: true });
  });

  it("skips overlapping scheduled polls for the same type so the in-flight fetch can publish", async () => {
    vi.useFakeTimers();

    try {
      const snapshotA = [{ id: "1", integrationId: "int-overlap-sync", date: "2026-01-02", entryType: "dinner", title: "In flight", text: "", recipe: null }];
      const snapshotB = [{ id: "2", integrationId: "int-overlap-sync", date: "2026-01-03", entryType: "dinner", title: "Next tick", text: "", recipe: null }];
      let resolveFetchA: ((value: unknown) => void) | undefined;
      const fetchADeferred = new Promise((resolve) => {
        resolveFetchA = resolve;
      });
      const getMealPlans = vi.fn()
        .mockImplementationOnce(() => fetchADeferred)
        .mockResolvedValueOnce(snapshotB);

      createIntegrationServiceMock.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        getMealPlans,
      });

      const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
      const prisma = (await import("../../../../app/lib/prisma")).default;

      const writeMock = vi.fn();
      const event = {
        node: { res: { write: writeMock } },
        context: {},
      } as unknown as Parameters<typeof registerClient>[0];
      registerClient(event);

      const integration = {
        id: "int-overlap-sync",
        name: "Meals",
        types: ["meal"],
        service: "mealie" as const,
        enabled: true,
        apiKey: null,
        baseUrl: null,
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      await setupIntegrationSync(integration, false);

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      await vi.waitFor(() => expect(getMealPlans).toHaveBeenCalledTimes(1));

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(getMealPlans).toHaveBeenCalledTimes(1);
      expect(writeMock).not.toHaveBeenCalled();

      resolveFetchA?.(snapshotA);
      await vi.waitFor(() => expect(writeMock).toHaveBeenCalledTimes(1));

      const syncInterval = syncManager.getSyncIntervals().get("int-overlap-sync:meal");
      expect(syncInterval?.lastEvent?.data).toEqual(snapshotA);

      const events = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
      expect(events).toHaveLength(1);
      expect(events[0].data).toEqual(snapshotA);

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      await vi.waitFor(() => expect(getMealPlans).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(writeMock).toHaveBeenCalledTimes(2));
      expect(syncInterval!.lastEvent?.data).toEqual(snapshotB);

      unregisterClient(event);
      syncManager.clearIntegrationSync("int-overlap-sync");
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("lets other types keep polling while one type has a scheduled fetch in flight", async () => {
    vi.useFakeTimers();

    try {
      const shoppingLists = [{ id: "list-1", name: "Groceries", items: [], itemCount: 0 }];
      const mealLists = [{ id: "1", integrationId: "int-overlap-types", date: "2026-01-02", entryType: "dinner", title: "Soup", text: "", recipe: null }];
      let resolveShopping: ((value: unknown) => void) | undefined;
      const shoppingDeferred = new Promise((resolve) => {
        resolveShopping = resolve;
      });
      const getShoppingLists = vi.fn(() => shoppingDeferred);
      const getMealPlans = vi.fn().mockResolvedValue(mealLists);

      createIntegrationServiceMock.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        getShoppingLists,
        getMealPlans,
      });

      const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
      const prisma = (await import("../../../../app/lib/prisma")).default;

      const writeMock = vi.fn();
      const event = {
        node: { res: { write: writeMock } },
        context: {},
      } as unknown as Parameters<typeof registerClient>[0];
      registerClient(event);

      const integration = {
        id: "int-overlap-types",
        name: "Mealie",
        types: ["shopping", "meal"],
        service: "mealie" as const,
        enabled: true,
        apiKey: null,
        baseUrl: null,
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      await setupIntegrationSync(integration, false);

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      await vi.waitFor(() => expect(getShoppingLists).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(getMealPlans).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => {
        const mealEvent = writeMock.mock.calls
          .map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")))
          .find(e => e.integrationType === "meal");
        expect(mealEvent?.data).toEqual(mealLists);
      });

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(getShoppingLists).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(getMealPlans).toHaveBeenCalledTimes(2));

      resolveShopping?.(shoppingLists);
      await vi.waitFor(() => {
        const shoppingEvent = writeMock.mock.calls
          .map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")))
          .find(e => e.integrationType === "shopping");
        expect(shoppingEvent?.data).toEqual(shoppingLists);
      });

      unregisterClient(event);
      syncManager.clearIntegrationSync("int-overlap-types");
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("discards sync results from an obsolete generation", async () => {
    const oldLists = [{ id: "list-old", name: "Old", items: [], itemCount: 0 }];
    const newLists = [{ id: "list-new", name: "New", items: [], itemCount: 0 }];
    let resolveShoppingA: ((value: unknown) => void) | undefined;
    const shoppingADeferred = new Promise((resolve) => {
      resolveShoppingA = resolve;
    });

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: vi.fn(() => shoppingADeferred),
      getMealPlans: vi.fn().mockResolvedValue([]),
    });

    const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];
    registerClient(event);

    const integration = {
      id: "int-obsolete-sync",
      name: "Mealie",
      types: ["shopping"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const setupA = setupIntegrationSync(integration, true);
    await vi.waitFor(() => expect(createIntegrationServiceMock).toHaveBeenCalledTimes(1));

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: vi.fn().mockResolvedValue(newLists),
      getMealPlans: vi.fn().mockResolvedValue([]),
    });
    await setupIntegrationSync(integration, true);

    const syncIntervals = syncManager.getSyncIntervals();
    const lastSyncAfterB = syncIntervals.get("int-obsolete-sync:shopping")?.lastSync;
    expect(lastSyncAfterB).toBeDefined();

    const eventsAfterB = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
    expect(eventsAfterB).toHaveLength(1);
    expect(eventsAfterB[0].data).toEqual(newLists);

    resolveShoppingA?.(oldLists);
    await setupA;

    expect(syncIntervals.get("int-obsolete-sync:shopping")?.lastSync).toBe(lastSyncAfterB);
    expect(writeMock).toHaveBeenCalledTimes(1);
    const eventsAfterA = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
    expect(eventsAfterA.map(e => e.data)).toEqual([newLists]);

    unregisterClient(event);
  });

  it("does not reuse setup generations after clearAllSyncIntervals", async () => {
    vi.useFakeTimers();

    try {
      const baselineTimers = vi.getTimerCount();
      let resolveServiceA: ((value: unknown) => void) | undefined;
      const serviceADeferred = new Promise((resolve) => {
        resolveServiceA = resolve;
      });
      const syncCount = vi.fn();
      createIntegrationServiceMock.mockReturnValueOnce(serviceADeferred);

      const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
      const integration = {
        id: "int-gen-reuse",
        name: "Calendar",
        types: ["calendar"],
        service: "iCal" as const,
        enabled: true,
        apiKey: null,
        baseUrl: null,
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const setupA = setupIntegrationSync(integration, false);
      await vi.waitFor(() => expect(createIntegrationServiceMock).toHaveBeenCalledTimes(1));

      syncManager.clearAllSyncIntervals();

      createIntegrationServiceMock.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        getEvents: vi.fn(async () => {
          syncCount();
          return [];
        }),
      });
      await setupIntegrationSync(integration, false);

      const syncIntervals = syncManager.getSyncIntervals();
      const replacementHandle = syncIntervals.get("int-gen-reuse:calendar")?.interval;
      expect(replacementHandle).toBeDefined();

      resolveServiceA?.({
        initialize: vi.fn().mockResolvedValue(undefined),
        getEvents: vi.fn().mockResolvedValue([]),
      });
      await setupA;

      expect(syncIntervals.get("int-gen-reuse:calendar")?.interval).toBe(replacementHandle);
      expect(syncManager.getActiveSyncIntervals()).toEqual(["int-gen-reuse"]);

      const syncsAfterSetup = syncCount.mock.calls.length;
      syncManager.clearIntegrationSync("int-gen-reuse");
      expect(syncIntervals.has("int-gen-reuse:calendar")).toBe(false);
      expect(vi.getTimerCount()).toBe(baselineTimers);

      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(syncCount.mock.calls.length).toBe(syncsAfterSetup);
      expect(vi.getTimerCount()).toBe(baselineTimers);
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("only sets up intervals for types enabled on the integration", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    await setupIntegrationSync({
      id: "int-meal-only",
      name: "Mealie",
      types: ["meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }, false);

    const syncIntervals = syncManager.getSyncIntervals();
    expect(syncIntervals.has("int-meal-only:meal")).toBe(true);
    expect(syncIntervals.has("int-meal-only:shopping")).toBe(false);
  });

  it("skips setup while the integration needs re-authorization", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);
    const prisma = (await import("../../../../app/lib/prisma")).default;
    const integration = {
      id: "int-reauth",
      name: "Calendar",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: { needsReauth: true },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    await expect(setupIntegrationSync(integration, true)).resolves.toBe("skipped_reauth");

    expect(createIntegrationServiceMock).not.toHaveBeenCalled();
    expect(mockService.getEvents).not.toHaveBeenCalled();
    expect(syncManager.getActiveSyncIntervals()).not.toContain("int-reauth");
  });

  it("does not clear a working setup when a stale needsReauth trigger resumes", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);
    const prisma = (await import("../../../../app/lib/prisma")).default;
    const staleIntegration = {
      id: "int-stale-reauth",
      name: "Calendar",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: { needsReauth: true },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const authorizedIntegration = {
      ...staleIntegration,
      settings: {},
    };

    let resolveStaleLookup: ((value: typeof staleIntegration) => void) | undefined;
    const staleLookup = new Promise<typeof staleIntegration>((resolve) => {
      resolveStaleLookup = resolve;
    });

    vi.mocked(prisma.integration.findUnique).mockReturnValueOnce(staleLookup as never);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
    const staleSetup = setupIntegrationSync(staleIntegration, true);
    await vi.waitFor(() => expect(prisma.integration.findUnique).toHaveBeenCalled());

    vi.mocked(prisma.integration.findUnique).mockResolvedValue(
      authorizedIntegration as Awaited<ReturnType<typeof prisma.integration.findUnique>>,
    );
    await expect(setupIntegrationSync(authorizedIntegration, true)).resolves.toBe("ready");
    expect(syncManager.getActiveSyncIntervals()).toContain("int-stale-reauth");

    resolveStaleLookup?.(staleIntegration);
    await expect(staleSetup).resolves.toBe("superseded");
    expect(syncManager.getActiveSyncIntervals()).toContain("int-stale-reauth");
    expect(createIntegrationServiceMock).toHaveBeenCalledTimes(1);
  });
});

describe("scheduled sync", () => {
  const integration = {
    id: "int-scheduled",
    name: "Calendar",
    types: ["calendar"],
    service: "iCal" as const,
    enabled: true,
    apiKey: null,
    baseUrl: null,
    icon: null,
    settings: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("syncs on each interval while re-authorization is not needed", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);
    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
    await setupIntegrationSync(integration, false);

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(mockService.getEvents).toHaveBeenCalledTimes(1);
    expect(syncManager.getActiveSyncIntervals()).toContain("int-scheduled");
  });

  it("stops scheduled sync once the integration needs re-authorization", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);
    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique)
      .mockResolvedValueOnce(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>)
      .mockResolvedValue({ settings: { needsReauth: true } } as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
    await setupIntegrationSync(integration, false);

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);

    expect(mockService.getEvents).not.toHaveBeenCalled();
    expect(syncManager.getActiveSyncIntervals()).not.toContain("int-scheduled");
  });

  it("does not clear a replacement setup when a superseded reauth lookup resolves", async () => {
    const prisma = (await import("../../../../app/lib/prisma")).default;
    let resolveReauthLookup: ((value: { settings: { needsReauth: boolean } }) => void) | undefined;
    const reauthLookup = new Promise<{ settings: { needsReauth: boolean } }>((resolve) => {
      resolveReauthLookup = resolve;
    });
    const replacementService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      getEvents: vi.fn().mockResolvedValue([{ id: "evt-1" }]),
    };

    createIntegrationServiceMock.mockResolvedValue(mockService);
    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce(
      integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>,
    );

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");
    await setupIntegrationSync(integration, false);

    vi.mocked(prisma.integration.findUnique).mockReturnValueOnce(reauthLookup as never);
    const pendingTick = vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    await vi.waitFor(() => expect(prisma.integration.findUnique).toHaveBeenCalledTimes(2));

    createIntegrationServiceMock.mockResolvedValue(replacementService);
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
    await setupIntegrationSync(integration, false);

    const syncIntervals = syncManager.getSyncIntervals();
    const replacementHandle = syncIntervals.get("int-scheduled:calendar")?.interval;
    expect(replacementHandle).toBeDefined();
    expect(syncManager.getActiveSyncIntervals()).toContain("int-scheduled");

    resolveReauthLookup?.({ settings: { needsReauth: true } });
    await pendingTick;

    expect(syncIntervals.get("int-scheduled:calendar")?.interval).toBe(replacementHandle);
    expect(syncManager.getActiveSyncIntervals()).toContain("int-scheduled");

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(replacementService.getEvents).toHaveBeenCalled();
  });
});

describe("registerClient / unregisterClient", () => {
  it("registers client and updates count", async () => {
    const { registerClient, unregisterClient, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const event = {
      node: { res: { write: vi.fn() } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];

    expect(syncManager.getConnectedClientsCount()).toBe(0);
    registerClient(event);
    expect(syncManager.getConnectedClientsCount()).toBe(1);
    unregisterClient(event);
    expect(syncManager.getConnectedClientsCount()).toBe(0);
  });
});

describe("syncManager", () => {
  it("clearIntegrationSync removes interval for given id", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);

    const { setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-clear",
      name: "Test",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);
    expect(syncManager.getActiveSyncIntervals()).toContain("int-clear");
    syncManager.clearIntegrationSync("int-clear");
    expect(syncManager.getActiveSyncIntervals()).not.toContain("int-clear");
  });

  it("clearIntegrationSync releases the generation entry and still allows a later setup", async () => {
    let resolveShoppingA: ((value: unknown) => void) | undefined;
    const shoppingADeferred = new Promise((resolve) => {
      resolveShoppingA = resolve;
    });
    const syncCount = vi.fn();

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: vi.fn(() => shoppingADeferred),
    });

    const { registerClient, unregisterClient, setupIntegrationSync, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];
    registerClient(event);

    const integration = {
      id: "int-clear-gen",
      name: "Mealie",
      types: ["shopping"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const setupA = setupIntegrationSync(integration, true);
    await vi.waitFor(() => expect(createIntegrationServiceMock).toHaveBeenCalledTimes(1));

    syncManager.clearIntegrationSync("int-clear-gen");
    expect(syncManager.getActiveSyncIntervals()).not.toContain("int-clear-gen");

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: vi.fn(async () => {
        syncCount();
        return [{ id: "list-new", name: "New", items: [], itemCount: 0 }];
      }),
    });
    await setupIntegrationSync(integration, true);
    expect(syncManager.getActiveSyncIntervals()).toContain("int-clear-gen");
    expect(syncCount).toHaveBeenCalledTimes(1);
    expect(writeMock).toHaveBeenCalledTimes(1);

    resolveShoppingA?.([{ id: "list-old", name: "Old", items: [], itemCount: 0 }]);
    await setupA;

    expect(writeMock).toHaveBeenCalledTimes(1);
    const events = writeMock.mock.calls.map(call => JSON.parse((call[0] as string).replace(/^data: /, "").replace(/\n\n$/, "")));
    expect(events[0].data[0].id).toBe("list-new");

    unregisterClient(event);
  });
});

describe("sendCachedSyncData", () => {
  it("returns without writing when integration not found", async () => {
    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(null);

    const { sendCachedSyncData } = await import("../../../../server/plugins/02.syncManager");

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncInterval = {
      integrationId: "int-missing",
      integrationName: "Test",
      integrationType: "calendar",
      interval: setInterval(() => {}, 60000),
      lastSync: new Date(),
    };

    await sendCachedSyncData(event, syncInterval);

    expect(writeMock).not.toHaveBeenCalled();
    clearInterval(syncInterval.interval);
  });

  it("returns without writing when service not in map", async () => {
    const prisma = (await import("../../../../app/lib/prisma")).default;
    const integration = {
      id: "int-orphan",
      name: "Orphan",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const { sendCachedSyncData } = await import("../../../../server/plugins/02.syncManager");

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncInterval = {
      integrationId: "int-orphan",
      integrationName: "Test",
      integrationType: "calendar",
      interval: setInterval(() => {}, 60000),
      lastSync: new Date(),
    };

    await sendCachedSyncData(event, syncInterval);

    expect(writeMock).not.toHaveBeenCalled();
    clearInterval(syncInterval.interval);
  });

  it("writes integration_sync payload for calendar when integration and service exist", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-send",
      name: "Send Test",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);

    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncIntervals = syncManager.getSyncIntervals();
    const syncInterval = syncIntervals.get("int-send:calendar");
    expect(syncInterval).toBeDefined();

    await sendCachedSyncData(event, syncInterval!);

    expect(writeMock).toHaveBeenCalledTimes(1);
    const written = writeMock.mock.calls[0]?.[0];
    expect(written).toContain("integration_sync");
    const parsed = JSON.parse((written as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(parsed.type).toBe("integration_sync");
    expect(parsed.integrationId).toBe("int-send");
    expect(parsed.integrationType).toBe("calendar");
    expect(parsed.data).toEqual([]);
    expect(syncInterval?.lastEvent?.data).toEqual([]);
    expect(mockService.getEvents).toHaveBeenCalledTimes(1);

    await sendCachedSyncData(event, syncInterval!);

    expect(mockService.getEvents).toHaveBeenCalledTimes(1);
    expect(writeMock).toHaveBeenCalledTimes(2);

    syncManager.clearIntegrationSync("int-send");
  });

  it("skips provider fetch when the loaded integration needs reauthorization", async () => {
    createIntegrationServiceMock.mockResolvedValue(mockService);

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-reauth-catchup",
      name: "Reauth Catchup",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);
    mockService.getEvents.mockClear();

    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      ...integration,
      settings: { needsReauth: true },
    } as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncInterval = syncManager.getSyncIntervals().get("int-reauth-catchup:calendar");
    expect(syncInterval).toBeDefined();

    await sendCachedSyncData(event, syncInterval!);

    expect(mockService.getEvents).not.toHaveBeenCalled();
    expect(writeMock).not.toHaveBeenCalled();
    expect(syncManager.getActiveSyncIntervals()).toContain("int-reauth-catchup");

    syncManager.clearIntegrationSync("int-reauth-catchup");
  });

  it("replays the stored snapshot and cursor without fetching the provider", async () => {
    const snapshot = [{ id: "1", integrationId: "int-replay", date: "2026-01-02", entryType: "dinner", title: "Tacos", text: "", recipe: null }];
    const getMealPlans = vi.fn().mockResolvedValue(snapshot);
    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getMealPlans,
    });

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-replay",
      name: "Meals",
      types: ["meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, true);
    expect(getMealPlans).toHaveBeenCalledTimes(1);

    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncInterval = syncManager.getSyncIntervals().get("int-replay:meal");
    expect(syncInterval?.lastEvent).toBeDefined();
    const storedCursor = syncInterval!.lastSync;

    await sendCachedSyncData(event, syncInterval!);

    expect(getMealPlans).toHaveBeenCalledTimes(1);
    expect(writeMock).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse((writeMock.mock.calls[0]?.[0] as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(parsed.data).toEqual(snapshot);
    expect(new Date(parsed.timestamp).getTime()).toBe(storedCursor.getTime());

    syncManager.clearIntegrationSync("int-replay");
  });

  it("keeps the last successful snapshot available after a later failed poll", async () => {
    vi.useFakeTimers();

    try {
      const snapshot = [{ id: "1", integrationId: "int-keep-success", date: "2026-01-02", entryType: "dinner", title: "Tacos", text: "", recipe: null }];
      const getMealPlans = vi.fn()
        .mockResolvedValueOnce(snapshot)
        .mockRejectedValueOnce(new Error("provider down"));
      createIntegrationServiceMock.mockResolvedValue({
        initialize: vi.fn().mockResolvedValue(undefined),
        getMealPlans,
      });

      const { registerClient, unregisterClient, setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");
      const prisma = (await import("../../../../app/lib/prisma")).default;

      const writeMock = vi.fn();
      const liveClient = {
        node: { res: { write: writeMock } },
        context: {},
      } as unknown as Parameters<typeof registerClient>[0];
      registerClient(liveClient);

      const integration = {
        id: "int-keep-success",
        name: "Meals",
        types: ["meal"],
        service: "mealie" as const,
        enabled: true,
        apiKey: null,
        baseUrl: null,
        icon: null,
        settings: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      await setupIntegrationSync(integration, true);
      expect(getMealPlans).toHaveBeenCalledTimes(1);

      const syncInterval = syncManager.getSyncIntervals().get("int-keep-success:meal");
      expect(syncInterval?.lastEvent?.data).toEqual(snapshot);
      const successfulCursor = syncInterval!.lastSync;

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      await vi.waitFor(() => expect(getMealPlans).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(writeMock).toHaveBeenCalledTimes(2));

      expect(syncInterval!.lastEvent?.data).toEqual(snapshot);
      expect(syncInterval!.lastSync).toBe(successfulCursor);
      const failureEvent = JSON.parse((writeMock.mock.calls[1]?.[0] as string).replace(/^data: /, "").replace(/\n\n$/, ""));
      expect(failureEvent.success).toBe(false);

      vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);
      const reconnectWrite = vi.fn();
      const reconnectEvent = {
        node: { res: { write: reconnectWrite } },
      } as unknown as Parameters<typeof sendCachedSyncData>[0];

      await sendCachedSyncData(reconnectEvent, syncInterval!);

      expect(getMealPlans).toHaveBeenCalledTimes(2);
      expect(reconnectWrite).toHaveBeenCalledTimes(1);
      const replayed = JSON.parse((reconnectWrite.mock.calls[0]?.[0] as string).replace(/^data: /, "").replace(/\n\n$/, ""));
      expect(replayed.success).toBe(true);
      expect(replayed.data).toEqual(snapshot);
      expect(new Date(replayed.timestamp).getTime()).toBe(successfulCursor.getTime());

      unregisterClient(liveClient);
      syncManager.clearIntegrationSync("int-keep-success");
    }
    finally {
      vi.useRealTimers();
    }
  });

  it("does not replay a replaced interval's lastEvent after findUnique", async () => {
    const snapshotA = [{ id: "1", integrationId: "int-stale-last-event", date: "2026-01-02", entryType: "dinner", title: "Old", text: "", recipe: null }];
    const snapshotB = [{ id: "2", integrationId: "int-stale-last-event", date: "2026-01-03", entryType: "dinner", title: "New", text: "", recipe: null }];

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getMealPlans: vi.fn().mockResolvedValue(snapshotA),
    });

    const { registerClient, unregisterClient, setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");
    const prisma = (await import("../../../../app/lib/prisma")).default;

    const integration = {
      id: "int-stale-last-event",
      name: "Meals",
      types: ["meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, true);
    const oldInterval = syncManager.getSyncIntervals().get("int-stale-last-event:meal");
    expect(oldInterval?.lastEvent?.data).toEqual(snapshotA);

    let resolveFindUnique: ((value: unknown) => void) | undefined;
    const findUniqueDeferred = new Promise((resolve) => {
      resolveFindUnique = resolve;
    });
    vi.mocked(prisma.integration.findUnique).mockImplementationOnce(() => findUniqueDeferred as ReturnType<typeof prisma.integration.findUnique>);

    const writeMock = vi.fn();
    const liveClient = {
      node: { res: { write: writeMock } },
      context: {},
    } as unknown as Parameters<typeof registerClient>[0];
    registerClient(liveClient);

    const reconnectEvent = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];
    const pendingReplay = sendCachedSyncData(reconnectEvent, oldInterval!);
    await vi.waitFor(() => expect(resolveFindUnique).toBeTypeOf("function"));

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getMealPlans: vi.fn().mockResolvedValue(snapshotB),
    });
    await setupIntegrationSync(integration, true);

    const replacement = syncManager.getSyncIntervals().get("int-stale-last-event:meal");
    expect(replacement).not.toBe(oldInterval);
    expect(replacement?.lastEvent?.data).toEqual(snapshotB);
    expect(writeMock).toHaveBeenCalledTimes(1);
    const liveUpdate = JSON.parse((writeMock.mock.calls[0]?.[0] as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(liveUpdate.data).toEqual(snapshotB);

    resolveFindUnique?.(integration);
    await pendingReplay;

    expect(writeMock).toHaveBeenCalledTimes(2);
    const replayed = JSON.parse((writeMock.mock.calls[1]?.[0] as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(replayed.data).toEqual(snapshotB);
    expect(replayed.data).not.toEqual(snapshotA);

    unregisterClient(liveClient);
    syncManager.clearIntegrationSync("int-stale-last-event");
  });

  it("prefers a live lastEvent even when its timestamp matches the reconnect cursor", async () => {
    const staleSnapshot = [{ id: "1", integrationId: "int-same-ms-replay", date: "2026-01-02", entryType: "dinner", title: "Stale", text: "", recipe: null }];
    const liveSnapshot = [{ id: "2", integrationId: "int-same-ms-replay", date: "2026-01-03", entryType: "dinner", title: "Live", text: "", recipe: null }];
    let resolveCatchUp: ((value: unknown) => void) | undefined;
    const catchUpDeferred = new Promise((resolve) => {
      resolveCatchUp = resolve;
    });

    const getMealPlans = vi.fn(() => catchUpDeferred);

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getMealPlans,
    });

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");
    const prisma = (await import("../../../../app/lib/prisma")).default;

    const integration = {
      id: "int-same-ms-replay",
      name: "Meals",
      types: ["meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const syncInterval = syncManager.getSyncIntervals().get("int-same-ms-replay:meal");
    expect(syncInterval).toBeDefined();
    expect(syncInterval?.lastEvent).toBeUndefined();
    const sharedCursor = syncInterval!.lastSync;

    const reconnectWrite = vi.fn();
    const reconnectEvent = {
      node: { res: { write: reconnectWrite } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];
    const pendingReplay = sendCachedSyncData(reconnectEvent, syncInterval!);
    await vi.waitFor(() => expect(getMealPlans).toHaveBeenCalledTimes(1));

    syncInterval!.lastEvent = {
      type: "integration_sync",
      integrationId: integration.id,
      integrationType: "meal",
      service: integration.service,
      data: liveSnapshot,
      timestamp: sharedCursor,
      success: true,
    };

    resolveCatchUp?.(staleSnapshot);
    await pendingReplay;

    expect(reconnectWrite).toHaveBeenCalledTimes(1);
    const replayed = JSON.parse((reconnectWrite.mock.calls[0]?.[0] as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(replayed.data).toEqual(liveSnapshot);
    expect(replayed.data).not.toEqual(staleSnapshot);
    expect(new Date(replayed.timestamp).getTime()).toBe(sharedCursor.getTime());

    syncManager.clearIntegrationSync("int-same-ms-replay");
  });

  it("discards a reconnect fetch when a newer sync advances the cursor during the fetch", async () => {
    const snapshotA = [{ id: "1", integrationId: "int-stale-replay", date: "2026-01-02", entryType: "dinner", title: "Old", text: "", recipe: null }];
    const snapshotB = [{ id: "2", integrationId: "int-stale-replay", date: "2026-01-03", entryType: "dinner", title: "New", text: "", recipe: null }];
    let resolveFetchA: ((value: unknown) => void) | undefined;
    const fetchADeferred = new Promise((resolve) => {
      resolveFetchA = resolve;
    });

    const getMealPlansA = vi.fn(() => fetchADeferred);
    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getMealPlans: getMealPlansA,
    });

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");
    const prisma = (await import("../../../../app/lib/prisma")).default;

    const integration = {
      id: "int-stale-replay",
      name: "Meals",
      types: ["meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncInterval = syncManager.getSyncIntervals().get("int-stale-replay:meal");
    expect(syncInterval).toBeDefined();

    const pendingReplay = sendCachedSyncData(event, syncInterval!);
    await vi.waitFor(() => expect(getMealPlansA).toHaveBeenCalledTimes(1));

    createIntegrationServiceMock.mockResolvedValue({
      initialize: vi.fn().mockResolvedValue(undefined),
      getMealPlans: vi.fn().mockResolvedValue(snapshotB),
    });
    await setupIntegrationSync(integration, true);

    const replacement = syncManager.getSyncIntervals().get("int-stale-replay:meal");
    expect(replacement?.lastEvent?.data).toEqual(snapshotB);
    const lastSyncAfterB = replacement!.lastSync;

    resolveFetchA?.(snapshotA);
    await pendingReplay;

    expect(writeMock).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse((writeMock.mock.calls[0]?.[0] as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(parsed.data).toEqual(snapshotB);
    expect(new Date(parsed.timestamp).getTime()).toBe(lastSyncAfterB.getTime());
    expect(parsed.data).not.toEqual(snapshotA);

    syncManager.clearIntegrationSync("int-stale-replay");
  });

  it("catches and logs when service getEvents throws", async () => {
    const failingService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      getEvents: vi.fn().mockRejectedValue(new Error("fetch failed")),
    };
    createIntegrationServiceMock.mockResolvedValue(failingService);

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-fail",
      name: "Fail",
      types: ["calendar"],
      service: "iCal" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);

    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncIntervals = syncManager.getSyncIntervals();
    const syncInterval = syncIntervals.get("int-fail:calendar")!;

    await sendCachedSyncData(event, syncInterval);

    expect(writeMock).not.toHaveBeenCalled();
    syncManager.clearIntegrationSync("int-fail");
  });

  it("writes integration_sync payload for shopping when integration and service exist", async () => {
    const mockLists = [{ id: "list-1", name: "Groceries", items: [], itemCount: 0 }];
    const shoppingService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      getShoppingLists: vi.fn().mockResolvedValue(mockLists),
    };
    createIntegrationServiceMock.mockResolvedValue(shoppingService);

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-shop",
      name: "Shop",
      types: ["shopping"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);

    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncIntervals = syncManager.getSyncIntervals();
    const syncInterval = syncIntervals.get("int-shop:shopping");
    expect(syncInterval).toBeDefined();

    await sendCachedSyncData(event, syncInterval!);

    expect(writeMock).toHaveBeenCalledTimes(1);
    const written = writeMock.mock.calls[0]?.[0];
    expect(written).toContain("integration_sync");
    const parsed = JSON.parse((written as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(parsed.type).toBe("integration_sync");
    expect(parsed.integrationId).toBe("int-shop");
    expect(parsed.integrationType).toBe("shopping");
    expect(parsed.data).toEqual(mockLists);

    syncManager.clearIntegrationSync("int-shop");
  });

  it("writes integration_sync payload for meal when integration and service exist", async () => {
    const mockMeals = [{ id: "1", integrationId: "int-meal", date: "2026-01-02", entryType: "dinner", title: "Tacos", text: "", recipe: null }];
    const mealService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      getMealPlans: vi.fn().mockResolvedValue(mockMeals),
    };
    createIntegrationServiceMock.mockResolvedValue(mealService);

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-meal",
      name: "Meals",
      types: ["meal"],
      service: "mealie" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);

    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncInterval = syncManager.getSyncIntervals().get("int-meal:meal");
    expect(syncInterval).toBeDefined();

    await sendCachedSyncData(event, syncInterval!);

    expect(mealService.getMealPlans).toHaveBeenCalled();
    const written = writeMock.mock.calls[0]?.[0];
    const parsed = JSON.parse((written as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(parsed.integrationType).toBe("meal");
    expect(parsed.data).toEqual(mockMeals);

    syncManager.clearIntegrationSync("int-meal");
  });

  it("writes integration_sync payload for todo when integration and service exist", async () => {
    const mockTodos = [{ id: "col-1", name: "Column", todos: [], order: 0 }];
    const todoService = {
      initialize: vi.fn().mockResolvedValue(undefined),
      getTodos: vi.fn().mockResolvedValue(mockTodos),
    };
    createIntegrationServiceMock.mockResolvedValue(todoService);

    const { setupIntegrationSync, sendCachedSyncData, syncManager } = await import("../../../../server/plugins/02.syncManager");

    const integration = {
      id: "int-todo",
      name: "Todo",
      types: ["todo"],
      service: "default" as const,
      enabled: true,
      apiKey: null,
      baseUrl: null,
      icon: null,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await setupIntegrationSync(integration, false);

    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.integration.findUnique).mockResolvedValue(integration as Awaited<ReturnType<typeof prisma.integration.findUnique>>);

    const writeMock = vi.fn();
    const event = {
      node: { res: { write: writeMock } },
    } as unknown as Parameters<typeof sendCachedSyncData>[0];

    const syncIntervals = syncManager.getSyncIntervals();
    const syncInterval = syncIntervals.get("int-todo:todo");
    expect(syncInterval).toBeDefined();

    await sendCachedSyncData(event, syncInterval!);

    expect(writeMock).toHaveBeenCalledTimes(1);
    const written = writeMock.mock.calls[0]?.[0];
    expect(written).toContain("integration_sync");
    const parsed = JSON.parse((written as string).replace(/^data: /, "").replace(/\n\n$/, ""));
    expect(parsed.type).toBe("integration_sync");
    expect(parsed.integrationId).toBe("int-todo");
    expect(parsed.integrationType).toBe("todo");
    expect(parsed.data).toEqual(mockTodos);

    syncManager.clearIntegrationSync("int-todo");
  });
});

describe("cleanUpPhantomUserReferences", () => {
  it("removes deleted user IDs from integration settings", async () => {
    const prisma = (await import("../../../../app/lib/prisma")).default;
    const settingsById = {
      "google-1": {
        calendars: [
          { id: "cal-1", user: ["ghost"], useUserColors: true },
          { id: "cal-2", user: ["user-2"], useUserColors: true },
        ],
      },
      "ical-1": { user: ["ghost", "user-2"] },
      "mealie-1": null,
    };
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "user-2" }] as never);
    vi.mocked(prisma.integration.findMany).mockResolvedValue([
      { id: "google-1" },
      { id: "ical-1" },
      { id: "mealie-1" },
    ] as never);
    vi.mocked(prisma.integration.findUnique).mockImplementation(async ({ where }) => ({
      settings: settingsById[where.id as keyof typeof settingsById],
    }) as never);

    const { cleanUpPhantomUserReferences } = await import("../../../../server/plugins/02.syncManager");
    const updated = await cleanUpPhantomUserReferences();

    expect(updated).toBe(2);
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(3);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(3);
    expect(prisma.integration.update).toHaveBeenCalledTimes(2);
    expect(prisma.integration.update).toHaveBeenCalledWith({
      where: { id: "google-1" },
      data: {
        settings: {
          calendars: [
            { id: "cal-1", user: [], useUserColors: false },
            { id: "cal-2", user: ["user-2"], useUserColors: true },
          ],
        },
      },
    });
    expect(prisma.integration.update).toHaveBeenCalledWith({
      where: { id: "ical-1" },
      data: { settings: { user: ["user-2"] } },
    });
  });

  it("does not update integrations when every referenced user exists", async () => {
    const prisma = (await import("../../../../app/lib/prisma")).default;
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "user-1" }] as never);
    vi.mocked(prisma.integration.findMany).mockResolvedValue([
      { id: "ical-1" },
    ] as never);
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      settings: { user: ["user-1"] },
    } as never);

    const { cleanUpPhantomUserReferences } = await import("../../../../server/plugins/02.syncManager");
    expect(await cleanUpPhantomUserReferences()).toBe(0);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.integration.update).not.toHaveBeenCalled();
  });
});
