import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";

import { consola } from "consola";

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    error: vi.fn(),
  },
}));

const { payloadStore } = vi.hoisted(() => ({
  payloadStore: { data: {} as Record<string, unknown> },
}));

mockNuxtImport("useNuxtApp", original => () => {
  const app = original();
  return new Proxy(app, {
    get(target, prop, receiver) {
      if (prop === "payload") {
        return new Proxy(target.payload, {
          get(payloadTarget, payloadProp, payloadReceiver) {
            if (payloadProp === "data")
              return payloadStore.data;
            return Reflect.get(payloadTarget, payloadProp, payloadReceiver);
          },
          set(payloadTarget, payloadProp, value) {
            if (payloadProp === "data") {
              payloadStore.data = value;
              return true;
            }
            return Reflect.set(payloadTarget, payloadProp, value);
          },
        });
      }
      return Reflect.get(target, prop, receiver);
    },
  });
});

import { useSyncManager } from "../../../../app/composables/useSyncManager";

describe("useSyncManager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    payloadStore.data = {};
  });

  it("should return getCachedIntegrationData from nuxtApp.payload.data", () => {
    payloadStore.data["calendar-events-int-1"] = [{ id: "e1", title: "E", start: new Date(), end: new Date() }];
    payloadStore.data["shopping-lists-int-2"] = [];
    const { getCachedIntegrationData } = useSyncManager();
    expect(getCachedIntegrationData("calendar", "int-1")).toEqual(payloadStore.data["calendar-events-int-1"]);
    expect(getCachedIntegrationData("shopping", "int-2")).toBe(payloadStore.data["shopping-lists-int-2"]);
  });

  it("should use todos and else cache keys in getCachedIntegrationData", () => {
    const todoData = [{ id: "t1", title: "T" }];
    const otherData = { custom: true };
    payloadStore.data["todos-tid"] = todoData;
    payloadStore.data["other-oid"] = otherData;
    const { getCachedIntegrationData } = useSyncManager();
    expect(getCachedIntegrationData("todo", "tid")).toEqual(todoData);
    expect(getCachedIntegrationData("other", "oid")).toEqual(otherData);
  });

  it("keeps the same payload.data reference for in-place writes and not for replacements", () => {
    const dataMap = useNuxtApp().payload.data;
    dataMap["probe"] = true;
    expect(useNuxtApp().payload.data).toBe(dataMap);

    useNuxtApp().payload.data = { replaced: true };
    expect(useNuxtApp().payload.data).not.toBe(dataMap);
    expect(useNuxtApp().payload.data).toEqual({ replaced: true });
  });

  it("should store data with setCachedIntegrationData", () => {
    const { setCachedIntegrationData, getCachedIntegrationData } = useSyncManager();
    const dataMap = useNuxtApp().payload.data;
    setCachedIntegrationData("meal", "m1", []);
    expect(useNuxtApp().payload.data).toBe(dataMap);
    expect(payloadStore.data["meal-plans-m1"]).toEqual([]);
    expect(getCachedIntegrationData("meal", "m1")).toEqual([]);
  });

  it("should return checkIntegrationCache true when cache key exists", () => {
    payloadStore.data["calendar-events-x"] = [];
    const { checkIntegrationCache } = useSyncManager();
    expect(checkIntegrationCache("calendar", "x")).toBe(true);
  });

  it("should return checkIntegrationCache false when cache key missing", () => {
    const { checkIntegrationCache } = useSyncManager();
    expect(checkIntegrationCache("calendar", "missing")).toBe(false);
  });

  it("should purge integration cache and call consola.debug", () => {
    payloadStore.data["shopping-lists-y"] = [];
    const { purgeIntegrationCache } = useSyncManager();
    purgeIntegrationCache("shopping", "y");
    expect(payloadStore.data["shopping-lists-y"]).toBeUndefined();
    expect(vi.mocked(consola.debug)).toHaveBeenCalledWith(
      "Use Sync Manager: Purged cache for shopping integration y",
    );
  });

  it("should purge events from disabled calendars only", () => {
    const now = new Date();
    payloadStore.data["calendar-events-c1"] = [
      { id: "a", title: "A", start: now, end: now, calendarId: "keep" },
      { id: "b", title: "B", start: now, end: now, calendarId: "drop" },
      { id: "c", title: "C", start: now, end: now },
    ];
    const { purgeCalendarEvents, getCachedIntegrationData } = useSyncManager();
    purgeCalendarEvents("c1", ["drop"]);
    expect((getCachedIntegrationData("calendar", "c1") as { id: string }[]).map(e => e.id)).toEqual(["a", "c"]);
  });
});
