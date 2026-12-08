import type { H3Event } from "h3";

import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { sendCachedSyncData, syncManager } from "~~/server/plugins/02.syncManager";

const { defineEventHandler } = useH3TestUtils();

vi.mock("h3", async () => {
  const actual = await vi.importActual("h3");
  return {
    ...actual,
    getQuery: (event: H3Event) => event?.context?.query || {},
    setResponseHeaders: vi.fn((event: H3Event, headers: Record<string, string>) => {
      if (event?.node?.res) {
        if (typeof event.node.res.setHeader !== "function") {
          event.node.res.setHeader = vi.fn();
        }
        Object.entries(headers).forEach(([key, value]) => {
          event.node.res.setHeader(key, value);
        });
      }
    }),
  };
});

import handler from "~~/server/api/sync/events.get";

vi.mock("~~/server/plugins/02.syncManager", () => ({
  syncManager: {
    registerClient: vi.fn(),
    unregisterClient: vi.fn(),
    getConnectedClientsCount: vi.fn(),
    getActiveSyncIntervals: vi.fn(),
    getSyncIntervals: vi.fn(),
  },
  sendCachedSyncData: vi.fn(),
}));

describe("gET /api/sync/events", () => {

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createMockEventWithStream = (query: Record<string, string> = {}) => {
    const writeMock = vi.fn();
    const setHeaderMock = vi.fn();
    const reqCloseCallbacks: Array<() => void> = [];
    const resCloseCallbacks: Array<() => void> = [];
    const errorCallbacks: Array<(err: Error) => void> = [];

    const reqOnMock = vi.fn((eventName: string, callback: () => void | ((err: Error) => void)) => {
      if (eventName === "close")
        reqCloseCallbacks.push(callback as () => void);
      if (eventName === "error")
        errorCallbacks.push(callback as (err: Error) => void);
    });

    const resOnMock = vi.fn((eventName: string, callback: () => void | ((err: Error) => void)) => {
      if (eventName === "close")
        resCloseCallbacks.push(callback as () => void);
    });

    const triggerReqClose = () => {
      reqCloseCallbacks.forEach(cb => cb());
    };

    const triggerResClose = () => {
      resCloseCallbacks.forEach(cb => cb());
    };

    const triggerError = (err: Error) => {
      errorCallbacks.forEach(cb => cb(err));
    };

    const resMock = {
      write: writeMock,
      setHeader: setHeaderMock,
      end: vi.fn(() => {
        resMock.writableEnded = true;
        triggerResClose();
      }),
      on: resOnMock,
      writableEnded: false,
      destroyed: false,
    };
    const endMock = resMock.end;

    const event = createMockH3Event({
      query,
    });

    event.node.res = resMock as unknown as typeof event.node.res;
    event.node.req = {
      on: reqOnMock,
    } as unknown as typeof event.node.req;

    if (!event.node.res.setHeader) {
      (event.node.res as unknown as { setHeader?: typeof setHeaderMock }).setHeader = setHeaderMock;
    }

    return {
      event,
      writeMock,
      reqOnMock,
      resOnMock,
      setHeaderMock,
      endMock,
      triggerClose: triggerReqClose,
      triggerReqClose,
      triggerResClose,
      triggerError,
    };
  };

  describe("establishes SSE connection successfully", () => {
    it("sends connection established event", async () => {
      const { event, writeMock, triggerClose } = createMockEventWithStream();

      vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue([]);
      vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(0);
      vi.mocked(syncManager.getSyncIntervals).mockReturnValue(
        new Map(),
      );

      let handlerError: Error | null = null;
      const handlerPromise = handler(event).catch((err) => {
        handlerError = err;
      });

      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setTimeout(resolve, 20));
      
      if (handlerError) {
        throw handlerError;
      }

      expect(syncManager.registerClient).toHaveBeenCalledWith(event);

      const writeCalls = writeMock.mock.calls;
      expect(writeCalls.length).toBeGreaterThan(0);

      const firstCall = writeCalls[0]?.[0];
      expect(firstCall).toBeDefined();
      expect(firstCall).toContain("connection_established");

      triggerClose();
      await new Promise(resolve => setTimeout(resolve, 10));
    }, 10000); // Increase timeout to 10s

    it("sends sync status event", async () => {
      const { event, writeMock, triggerClose } = createMockEventWithStream();

      const mockActiveIntervals = ["integration-1", "integration-2"];
      vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue(
        mockActiveIntervals,
      );
      vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(1);
      vi.mocked(syncManager.getSyncIntervals).mockReturnValue(
        new Map(),
      );

      handler(event).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 20));

      const writeCalls = writeMock.mock.calls;
      const statusCall = writeCalls.find(call =>
        call[0]?.includes("sync_status"),
      );

      expect(statusCall).toBeDefined();
      if (statusCall) {
        const statusData = JSON.parse(
          statusCall[0].replace("data: ", "").replace("\n\n", ""),
        );
        expect(statusData.type).toBe("sync_status");
        expect(statusData.activeIntegrations).toEqual(mockActiveIntervals);
      }

      triggerClose();
      await new Promise(resolve => setTimeout(resolve, 10));
    });

    it("sends cached sync data when client timestamp is older", async () => {
      const { event, writeMock, triggerClose } = createMockEventWithStream();

      const clientTimestamp = new Date("2025-01-01T00:00:00Z");
      const serverLastSync = new Date("2025-01-02T00:00:00Z");

      const mockSyncInterval = {
        integrationId: "integration-1",
        integrationName: "Test Integration",
        integrationType: "calendar",
        interval: setInterval(() => {}, 1000),
        lastSync: serverLastSync,
        lastEvent: {
          type: "integration_sync" as const,
          integrationId: "integration-1",
          integrationType: "calendar",
          service: "iCal",
          data: [],
          timestamp: serverLastSync,
          success: true,
        },
      };

      try {
        const syncIntervalsMap = new Map([
          ["integration-1:calendar", mockSyncInterval],
        ]);

        vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue([
          "integration-1",
        ]);
        vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(1);
        vi.mocked(syncManager.getSyncIntervals).mockReturnValue(
          syncIntervalsMap,
        );

        const eventWithQuery = createMockH3Event({
          query: {
            "integration-1:calendar": clientTimestamp.toISOString(),
          },
        });

        eventWithQuery.node.res = event.node.res;
        eventWithQuery.node.req = event.node.req;

        handler(eventWithQuery).catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(sendCachedSyncData).toHaveBeenCalledWith(
          eventWithQuery,
          mockSyncInterval,
        );
      }
      finally {
        clearInterval(mockSyncInterval.interval);
        triggerClose();
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    });

    it("replays a missed meal update after a newer shopping cursor for the same integration", async () => {
      const { event, triggerClose } = createMockEventWithStream();

      const mealLastSync = new Date("2025-01-01T10:00:00Z");
      const shoppingLastSync = new Date("2025-01-01T10:05:00Z");

      const mealInterval = {
        integrationId: "int-multi",
        integrationName: "Mealie",
        integrationType: "meal",
        interval: setInterval(() => {}, 1000),
        lastSync: mealLastSync,
      };
      const shoppingInterval = {
        integrationId: "int-multi",
        integrationName: "Mealie",
        integrationType: "shopping",
        interval: setInterval(() => {}, 1000),
        lastSync: shoppingLastSync,
      };

      try {
        vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue(["int-multi"]);
        vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(1);
        vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map([
          ["int-multi:meal", mealInterval],
          ["int-multi:shopping", shoppingInterval],
        ]));

        const eventWithQuery = createMockH3Event({
          query: {
            "int-multi:shopping": shoppingLastSync.toISOString(),
          },
        });
        eventWithQuery.node.res = event.node.res;
        eventWithQuery.node.req = event.node.req;

        handler(eventWithQuery).catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(sendCachedSyncData).toHaveBeenCalledWith(eventWithQuery, mealInterval);
        expect(sendCachedSyncData).not.toHaveBeenCalledWith(eventWithQuery, shoppingInterval);
      }
      finally {
        clearInterval(mealInterval.interval);
        clearInterval(shoppingInterval.interval);
        triggerClose();
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    });

  });

  describe("invalid timestamp in query", () => {
    it("does not throw and continues flow when timestamp is invalid", async () => {
      const { event, writeMock, triggerClose } = createMockEventWithStream({
        "integration-1": "not-a-valid-date",
      });

      vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue([]);
      vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(0);
      vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map());

      let handlerError: Error | null = null;
      handler(event).catch((err) => { handlerError = err; });

      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(handlerError).toBeNull();
      expect(syncManager.registerClient).toHaveBeenCalledWith(event);
      expect(writeMock.mock.calls.length).toBeGreaterThan(0);

      triggerClose();
      await new Promise(resolve => setTimeout(resolve, 10));
    });

    it("sends cached sync data when reconnect timestamp is invalid", async () => {
      const { event, triggerClose } = createMockEventWithStream();
      const serverLastSync = new Date("2025-01-02T00:00:00Z");
      const mockSyncInterval = {
        integrationId: "integration-1",
        integrationName: "Test Integration",
        integrationType: "calendar",
        interval: setInterval(() => {}, 1000),
        lastSync: serverLastSync,
        lastEvent: {
          type: "integration_sync" as const,
          integrationId: "integration-1",
          integrationType: "calendar",
          service: "iCal",
          data: [],
          timestamp: serverLastSync,
          success: true,
        },
      };

      try {
        vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue(["integration-1"]);
        vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(1);
        vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map([
          ["integration-1:calendar", mockSyncInterval],
        ]));

        const eventWithQuery = createMockH3Event({
          query: {
            "integration-1:calendar": "not-a-date",
          },
        });
        eventWithQuery.node.res = event.node.res;
        eventWithQuery.node.req = event.node.req;

        handler(eventWithQuery).catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(sendCachedSyncData).toHaveBeenCalledWith(eventWithQuery, mockSyncInterval);
      }
      finally {
        clearInterval(mockSyncInterval.interval);
        triggerClose();
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    });
  });

  describe("close and error handlers", () => {
    it("calls unregisterClient when req close is triggered", async () => {
      const { event, triggerReqClose } = createMockEventWithStream();

      vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue([]);
      vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(0);
      vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map());

      handler(event).catch(() => {});
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(syncManager.unregisterClient).not.toHaveBeenCalled();
      triggerReqClose();
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(syncManager.unregisterClient).toHaveBeenCalledWith(event);
    });

    it("unregisters during replay and skips heartbeat after the response closes", async () => {
      vi.useFakeTimers();
      const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
      const { event, writeMock, resOnMock, triggerResClose } = createMockEventWithStream();
      let resolveReplay: (() => void) | undefined;
      const replayStarted = Promise.withResolvers<void>();
      const mockSyncInterval = {
        integrationId: "integration-1",
        integrationName: "Test Integration",
        integrationType: "calendar",
        interval: setInterval(() => {}, 1000),
        lastSync: new Date("2025-01-02T00:00:00Z"),
      };

      try {
        vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue(["integration-1"]);
        vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(1);
        vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map([
          ["integration-1:calendar", mockSyncInterval],
        ]));
        vi.mocked(sendCachedSyncData).mockImplementation(async () => {
          replayStarted.resolve();
          await new Promise<void>((resolve) => {
            resolveReplay = resolve;
          });
        });

        const handlerPromise = handler(event);
        await replayStarted.promise;

        expect(resOnMock).toHaveBeenCalledWith("close", expect.any(Function));
        expect(syncManager.unregisterClient).not.toHaveBeenCalled();

        triggerResClose();
        expect(syncManager.unregisterClient).toHaveBeenCalledWith(event);
        expect(syncManager.unregisterClient).toHaveBeenCalledTimes(1);

        resolveReplay?.();
        await expect(handlerPromise).resolves.toBeUndefined();

        expect(setIntervalSpy.mock.calls.some(([, ms]) => ms === 30000)).toBe(false);

        await vi.advanceTimersByTimeAsync(30000);
        expect(writeMock.mock.calls.some(
          ([chunk]) => typeof chunk === "string" && chunk.includes("\"type\":\"heartbeat\""),
        )).toBe(false);
        expect(syncManager.unregisterClient).toHaveBeenCalledTimes(1);
      }
      finally {
        clearInterval(mockSyncInterval.interval);
        resolveReplay?.();
        triggerResClose();
        setIntervalSpy.mockRestore();
        vi.useRealTimers();
      }
    });

    it("calls unregisterClient when req error is triggered", async () => {
      const { event, triggerError } = createMockEventWithStream();

      vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue([]);
      vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(0);
      vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map());

      handler(event).catch(() => {});
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(syncManager.unregisterClient).not.toHaveBeenCalled();
      triggerError(new Error("some error"));
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(syncManager.unregisterClient).toHaveBeenCalledWith(event);
    });

    it("calls unregisterClient when req error is triggered with aborted message", async () => {
      const { event, triggerError } = createMockEventWithStream();

      vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue([]);
      vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(0);
      vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map());

      handler(event).catch(() => {});
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(syncManager.unregisterClient).not.toHaveBeenCalled();
      triggerError(new Error("aborted"));
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(syncManager.unregisterClient).toHaveBeenCalledWith(event);
    });

    it("ends the stream and settles when a heartbeat write fails", async () => {
      vi.useFakeTimers();
      try {
        const { event, writeMock, endMock } = createMockEventWithStream();

        vi.mocked(syncManager.getActiveSyncIntervals).mockReturnValue([]);
        vi.mocked(syncManager.getConnectedClientsCount).mockReturnValue(0);
        vi.mocked(syncManager.getSyncIntervals).mockReturnValue(new Map());

        writeMock.mockImplementation((chunk: string) => {
          if (chunk.includes("\"type\":\"heartbeat\""))
            throw new Error("socket closed");
        });

        const handlerPromise = handler(event);
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(30000);
        await expect(handlerPromise).resolves.toBeUndefined();

        expect(syncManager.unregisterClient).toHaveBeenCalledWith(event);
        expect(syncManager.unregisterClient).toHaveBeenCalledTimes(1);
        expect(endMock).toHaveBeenCalledTimes(1);
      }
      finally {
        vi.useRealTimers();
      }
    });
  });

  describe("error handling", () => {
    it("handles errors when setting up sync stream", async () => {
      const { event } = createMockEventWithStream();

      vi.mocked(syncManager.registerClient).mockImplementation(() => {
        throw new Error("Registration error");
      });

      await expect(handler(event)).rejects.toThrow();
    });
  });
});
