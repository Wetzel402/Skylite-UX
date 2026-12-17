import { CalendarDate } from "@internationalized/date";
import { createIntegration as createBaseIntegration } from "~~/test/nuxt/mocks/integration";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

import type { Integration } from "~/types/database";
import type { MealIntegrationService, MealPlanEntry } from "~/types/integrations";

import {
  addAppDays,
  appToday,
  formatAppDateKey,
  parseAppDateInput,
} from "~/lib/appTimezone";

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const { integrationsRef, services, triggerImmediateSyncFn } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref, shallowReactive } = require("vue");
  return {
    integrationsRef: ref([]),
    services: shallowReactive(new Map<string, unknown>()) as Map<string, unknown>,
    triggerImmediateSyncFn: vi.fn(() => Promise.resolve()),
  };
});

vi.mock("~/composables/useIntegrations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/composables/useIntegrations")>();
  return {
    ...actual,
    useIntegrations: () => ({
      integrations: integrationsRef,
      getService: (id: string) => services.get(id),
      getIntegrationLabel: (id: string) => id,
      getIntegrationsByType: (type: string) =>
        (integrationsRef.value as Integration[]).filter(i => i.enabled && i.types.includes(type)),
    }),
  };
});

vi.mock("~/composables/useSyncManager", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/composables/useSyncManager")>();
  return {
    ...actual,
    useSyncManager: () => ({
      ...actual.useSyncManager(),
      triggerImmediateSync: triggerImmediateSyncFn,
    }),
  };
});

import {
  getMealEventId,
  getMealsByDate,
  getMealSummaryDate,
  isMealSummaryEvent,
  mealDayToCalendarEvent,
  mealEntryDisplayNote,
  mealEntryToCalendarEvent,
  pickDefaultShoppingListId,
  sortMealEntries,
  useMealPlans,
} from "../../../../app/composables/useMealPlans";

const today = formatAppDateKey(appToday());
const farFuture = formatAppDateKey(appToday().add({ years: 2 }));

function appDay(isoDate: string) {
  return parseAppDateInput(isoDate);
}

function shiftAppKey(isoDate: string, days: number) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return formatAppDateKey(addAppDays(new CalendarDate(year!, month!, day!), days));
}

function shiftAppDay(isoDate: string, days: number) {
  return appDay(shiftAppKey(isoDate, days));
}

function createIntegration(overrides: Partial<Integration> = {}): Integration {
  return {
    ...createBaseIntegration({
      id: "meal-1",
      name: "Mealie Meal Planning",
      types: ["meal"],
      service: "mealie",
      settings: null,
    }),
    ...overrides,
  };
}

function createEntry(overrides: Partial<MealPlanEntry> = {}): MealPlanEntry {
  return {
    id: "1",
    integrationId: "meal-1",
    date: today,
    entryType: "dinner",
    title: "Tacos",
    text: "",
    recipe: null,
    integrationData: { groupId: "group-1", userId: "user-1" },
    ...overrides,
  };
}

function createService(overrides: Partial<Record<keyof MealIntegrationService, ReturnType<typeof vi.fn>>> = {}) {
  return {
    getMealPlans: vi.fn().mockResolvedValue([]),
    createMealPlan: vi.fn(),
    updateMealPlan: vi.fn(),
    deleteMealPlan: vi.fn().mockResolvedValue(undefined),
    addRecipeToShoppingList: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function setCache(integrationId: string, entries: MealPlanEntry[]) {
  const nuxtApp = useNuxtApp();
  nuxtApp.payload.data = { ...nuxtApp.payload.data, [`meal-plans-${integrationId}`]: entries };
}

describe("useMealPlans helpers", () => {
  it("picks the preferred list, then a grocery list, then the first list", () => {
    const lists = [
      { id: "hw", name: "Hardware store run" },
      { id: "costco", name: "Costco" },
      { id: "groc", name: "Groceries" },
    ];
    expect(pickDefaultShoppingListId(lists)).toBe("groc");
    expect(pickDefaultShoppingListId(lists, [undefined, "costco"])).toBe("costco");
    expect(pickDefaultShoppingListId(lists, ["gone", "hw"])).toBe("hw");
    expect(pickDefaultShoppingListId(lists.slice(0, 2))).toBe("hw");
    expect(pickDefaultShoppingListId([])).toBeUndefined();
  });

  it("maps entries to all-day calendar events on the UTC date", () => {
    const event = mealEntryToCalendarEvent(createEntry({ date: "2026-03-08" }));
    expect(event.id).toBe("meal-1:1");
    expect(event.allDay).toBe(true);
    expect(event.start.toISOString()).toBe("2026-03-08T00:00:00.000Z");
    expect(event.end.toISOString()).toBe("2026-03-09T00:00:00.000Z");
    expect(event.integrationId).toBe("meal-1");
  });

  it("keeps distinct notes on recipe-backed calendar events", () => {
    const event = mealEntryToCalendarEvent(createEntry({
      title: "",
      text: "Make a double batch",
      recipe: {
        id: "r1",
        slug: "soup",
        name: "Soup",
        description: "Brothy and warm",
        imageUrl: null,
        totalTime: null,
      },
    }));
    expect(event.title).toBe("Soup");
    expect(event.description).toBe("Make a double batch");
  });

  it("suppresses notes that duplicate recipe name, description, or title", () => {
    const recipe = {
      id: "r1",
      slug: "soup",
      name: "Soup",
      description: "Brothy and warm",
      imageUrl: null,
      totalTime: null,
    };
    expect(mealEntryDisplayNote(createEntry({ title: "", text: "Soup", recipe }))).toBe("");
    expect(mealEntryDisplayNote(createEntry({ title: "", text: "Brothy and warm", recipe }))).toBe("");
    expect(mealEntryDisplayNote(createEntry({ title: "Leftovers", text: "Leftovers", recipe: null }))).toBe("");
    expect(mealEntryDisplayNote(createEntry({ title: "", text: "  Make a double batch  ", recipe }))).toBe("Make a double batch");
    expect(mealEntryDisplayNote(createEntry({ title: "Tacos", text: "  ", recipe: null }))).toBe("");
  });

  it("keeps all-day bounds on consecutive UTC midnights across US spring-forward", () => {
    const event = mealEntryToCalendarEvent(createEntry({ date: "2026-03-08" }));
    expect(event.start.toISOString()).toBe("2026-03-08T00:00:00.000Z");
    expect(event.end.toISOString()).toBe("2026-03-09T00:00:00.000Z");
  });

  it("keeps all-day bounds on consecutive UTC midnights across US fall-back", () => {
    const event = mealEntryToCalendarEvent(createEntry({ date: "2026-11-01" }));
    expect(event.start.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(event.end.toISOString()).toBe("2026-11-02T00:00:00.000Z");
  });

  it("sorts by date and then by meal order", () => {
    const sorted = sortMealEntries([
      createEntry({ id: "a", date: "2026-01-02", entryType: "breakfast" }),
      createEntry({ id: "b", date: "2026-01-01", entryType: "dessert" }),
      createEntry({ id: "c", date: "2026-01-01", entryType: "breakfast" }),
      createEntry({ id: "d", date: "2026-01-01", entryType: "dinner" }),
    ]);
    expect(sorted.map(entry => entry.id)).toEqual(["c", "d", "b", "a"]);
  });

  it("builds event ids from integration and entry ids", () => {
    expect(getMealEventId({ integrationId: "x", id: "9" })).toBe("x:9");
  });

  it("groups meals by date in meal order", () => {
    const byDate = getMealsByDate([
      createEntry({ id: "a", date: "2026-01-02", entryType: "dinner" }),
      createEntry({ id: "b", date: "2026-01-01", entryType: "dinner" }),
      createEntry({ id: "c", date: "2026-01-01", entryType: "breakfast" }),
    ]);
    expect(Array.from(byDate.keys())).toEqual(["2026-01-01", "2026-01-02"]);
    expect(byDate.get("2026-01-01")?.map(entry => entry.id)).toEqual(["c", "b"]);
  });

  it("builds one all-day summary event per day", () => {
    const event = mealDayToCalendarEvent("2026-03-08", [
      createEntry({ id: "a", entryType: "dinner", title: "Tacos" }),
      createEntry({ id: "b", entryType: "breakfast", title: "Pancakes" }),
    ]);
    expect(event.id).toBe("meals:2026-03-08");
    expect(event.title).toBe("Pancakes · Tacos");
    expect(event.description).toBe("Breakfast: Pancakes\nDinner: Tacos");
    expect(event.allDay).toBe(true);
    expect(event.start.toISOString()).toBe("2026-03-08T00:00:00.000Z");
    expect(event.end.toISOString()).toBe("2026-03-09T00:00:00.000Z");
    expect(isMealSummaryEvent(event)).toBe(true);
    expect(getMealSummaryDate(event)).toBe("2026-03-08");
    expect(isMealSummaryEvent(mealEntryToCalendarEvent(createEntry()))).toBe(false);
    expect(getMealSummaryDate(mealEntryToCalendarEvent(createEntry()))).toBeNull();
  });
});

describe("useMealPlans", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    services.clear();
    integrationsRef.value = [createIntegration()];
    useState("meal-plans-ranges").value = {};
    useState("meal-plans-fetched-ranges").value = {};
    useState("meal-plans-range-epoch").value = 0;
    useState("meal-plans-range-read-seq").value = 0;
    useState("meal-plans-range-date-owners").value = {};
    useState("meal-plans-range-date-claim-prev").value = {};
    useState("meal-plans-range-date-covered").value = {};
    useState("meal-plans-range-reads-in-flight").value = {};
    useState("meal-plans-range-id-owners").value = {};
    useState("meal-plans-pending-mutations").value = 0;
    useState("meal-plans-deferred-ranges").value = {};
    useState("meal-plans-range-errors").value = {};
    setCache("meal-1", []);
    setCache("meal-2", []);
  });

  it("merges cached meals from enabled meal integrations only", () => {
    integrationsRef.value = [
      createIntegration(),
      createIntegration({ id: "meal-2", enabled: false }),
      createIntegration({ id: "shop-1", types: ["shopping"] }),
    ];
    setCache("meal-1", [createEntry({ id: "2", entryType: "lunch" }), createEntry()]);
    setCache("meal-2", [createEntry({ id: "3", integrationId: "meal-2" })]);

    const { meals, mealsByEventId, hasMealIntegrations } = useMealPlans();

    expect(meals.value.map(entry => entry.id)).toEqual(["2", "1"]);
    expect(hasMealIntegrations.value).toBe(true);
    expect(mealsByEventId.value.get("meal-1:1")?.title).toBe("Tacos");
  });

  it("reports meal capabilities from the integration's config", () => {
    integrationsRef.value = [
      createIntegration(),
      createIntegration({ id: "meal-2", service: "tandoor" }),
      createIntegration({ id: "meal-3", service: "unknown" }),
    ];

    const { hasMealCapability } = useMealPlans();

    expect(hasMealCapability("meal-1", "random_recipes")).toBe(true);
    expect(hasMealCapability("meal-2", "add_to_shopping")).toBe(true);
    expect(hasMealCapability("meal-1", "add_items")).toBe(false);
    expect(hasMealCapability("meal-3", "add_meals")).toBe(false);
    expect(hasMealCapability("missing", "add_meals")).toBe(false);
  });

  it("creates meals, caches them and syncs in the background", async () => {
    const created = createEntry({ id: "5", title: "Curry" });
    const service = createService({ createMealPlan: vi.fn().mockResolvedValue(created) });
    services.set("meal-1", service);

    const { createMeal, meals } = useMealPlans();
    await createMeal("meal-1", { date: today, entryType: "dinner", title: "Curry", text: "", recipeId: null });

    expect(service.createMealPlan).toHaveBeenCalled();
    expect(meals.value.map(entry => entry.id)).toContain("5");
    expect(triggerImmediateSyncFn).toHaveBeenCalledWith("meal-1");
  });

  it("keeps the service instance as this when creating a meal", async () => {
    const created = createEntry({ id: "7", title: "Soup" });
    class BoundMealService {
      marker = "bound";
      async createMealPlan() {
        if (this.marker !== "bound")
          throw new TypeError("can't access property \"marker\", this is undefined");
        return created;
      }
    }
    services.set("meal-1", new BoundMealService());

    const { createMeal, meals } = useMealPlans();
    await expect(createMeal("meal-1", {
      date: today,
      entryType: "dinner",
      title: "Soup",
      text: "",
      recipeId: null,
    })).resolves.toEqual(created);
    expect(meals.value.map(entry => entry.id)).toContain("7");
  });

  it("keeps meals outside the sync window in range state", async () => {
    const created = createEntry({ id: "6", date: farFuture });
    services.set("meal-1", createService({ createMealPlan: vi.fn().mockResolvedValue(created) }));

    const { createMeal, meals } = useMealPlans();
    await createMeal("meal-1", { date: farFuture, entryType: "dinner", title: "Tacos", text: "", recipeId: null });

    expect(useNuxtApp().payload.data["meal-plans-meal-1"]).toEqual([]);
    expect(meals.value.map(entry => entry.id)).toContain("6");
  });

  it("restores only the failed entry when an update fails", async () => {
    const original = createEntry();
    setCache("meal-1", [original]);
    services.set("meal-1", createService({ updateMealPlan: vi.fn().mockRejectedValue(new Error("boom")) }));

    const { updateMeal, meals } = useMealPlans();
    await expect(updateMeal(original, {
      date: today,
      entryType: "lunch",
      title: "Changed",
      text: "",
      recipeId: null,
    })).rejects.toThrow("boom");

    expect(meals.value).toEqual([original]);
  });

  it("preserves newer meals when a failed update rolls back", async () => {
    const original = createEntry();
    const created = createEntry({ id: "2", title: "Soup" });
    setCache("meal-1", [original]);
    let resolveUpdate: ((error: Error) => void) | undefined;
    services.set("meal-1", createService({
      updateMealPlan: vi.fn().mockImplementation(() => new Promise((_, reject) => {
        resolveUpdate = reject;
      })),
      createMealPlan: vi.fn().mockResolvedValue(created),
    }));

    const { updateMeal, createMeal, meals } = useMealPlans();
    const pendingUpdate = updateMeal(original, {
      date: today,
      entryType: "lunch",
      title: "Changed",
      text: "",
      recipeId: null,
    });
    await createMeal("meal-1", { date: today, entryType: "dinner", title: "Soup", text: "", recipeId: null });
    resolveUpdate?.(new Error("boom"));
    await expect(pendingUpdate).rejects.toThrow("boom");

    expect(meals.value.map(entry => entry.id).sort()).toEqual(["1", "2"]);
    expect(meals.value.find(entry => entry.id === "1")).toEqual(original);
  });

  it("removes meals on delete", async () => {
    const entry = createEntry();
    setCache("meal-1", [entry]);
    const service = createService();
    services.set("meal-1", service);

    const { deleteMeal, meals } = useMealPlans();
    await deleteMeal(entry);
    expect(meals.value).toEqual([]);
    expect(service.deleteMealPlan).toHaveBeenCalledWith("1");
  });

  it("restores only the deleted entry when a delete fails", async () => {
    const entry = createEntry();
    const other = createEntry({ id: "2", title: "Soup" });
    setCache("meal-1", [entry, other]);
    let resolveDelete: ((error: Error) => void) | undefined;
    services.set("meal-1", createService({
      deleteMealPlan: vi.fn().mockImplementation(() => new Promise((_, reject) => {
        resolveDelete = reject;
      })),
      createMealPlan: vi.fn().mockResolvedValue(createEntry({ id: "3", title: "Salad" })),
    }));

    const { deleteMeal, createMeal, meals } = useMealPlans();
    const pendingDelete = deleteMeal(entry);
    await createMeal("meal-1", { date: today, entryType: "dinner", title: "Salad", text: "", recipeId: null });
    resolveDelete?.(new Error("nope"));
    await expect(pendingDelete).rejects.toThrow("nope");

    expect(meals.value.map(entry => entry.id).sort()).toEqual(["1", "2", "3"]);
    expect(meals.value.find(e => e.id === "1")).toEqual(entry);
  });

  it("only fetches ranges outside the sync window, once per range", async () => {
    const future = createEntry({ id: "7", date: farFuture });
    const service = createService({ getMealPlans: vi.fn().mockResolvedValue([future]) });
    services.set("meal-1", service);

    const { ensureRange, meals } = useMealPlans();
    await ensureRange(new Date(), new Date());
    expect(service.getMealPlans).not.toHaveBeenCalled();

    const start = appDay(farFuture);
    await ensureRange(start, start);
    await ensureRange(start, start);

    expect(service.getMealPlans).toHaveBeenCalledTimes(1);
    expect(service.getMealPlans).toHaveBeenCalledWith(farFuture, farFuture);
    expect(meals.value.map(entry => entry.id)).toContain("7");
  });

  it("exposes a range-load error and retries the same view after failure", async () => {
    const future = createEntry({ id: "18", date: farFuture, title: "Recovered" });
    const service = createService({
      getMealPlans: vi.fn()
        .mockRejectedValueOnce(new Error("provider down"))
        .mockResolvedValueOnce([future]),
    });
    services.set("meal-1", service);

    const { ensureRange, getRangeLoadError, retryRangeLoad, meals } = useMealPlans();
    const start = appDay(farFuture);

    await ensureRange(start, start);
    expect(service.getMealPlans).toHaveBeenCalledTimes(1);
    expect(getRangeLoadError(start, start)).toBe("provider down");
    expect(meals.value.map(entry => entry.id)).not.toContain("18");

    await retryRangeLoad(start, start);
    expect(service.getMealPlans).toHaveBeenCalledTimes(2);
    expect(getRangeLoadError(start, start)).toBeNull();
    expect(meals.value.map(entry => entry.id)).toContain("18");
  });

  it("reconciles overlapping range meals into the sync cache", async () => {
    setCache("meal-1", [createEntry({ id: "1", title: "Stale" })]);
    const updated = createEntry({ id: "1", title: "Fresh" });
    const outside = createEntry({ id: "2", date: farFuture, title: "Outside" });
    const service = createService({
      getMealPlans: vi.fn().mockResolvedValue([updated, outside]),
    });
    services.set("meal-1", service);

    const { ensureRange, meals } = useMealPlans();
    await ensureRange(appDay(today), appDay(farFuture));

    expect(useNuxtApp().payload.data["meal-plans-meal-1"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "1", title: "Fresh" })]),
    );
    expect(meals.value.find(entry => entry.id === "1")?.title).toBe("Fresh");
    expect(meals.value.map(entry => entry.id).sort()).toEqual(["1", "2"]);
  });

  it("removes obsolete meals inside a refreshed date range", async () => {
    const moved = createEntry({ id: "12", date: farFuture, title: "Moved" });
    const outside = createEntry({
      id: "13",
      date: shiftAppKey(farFuture, 3),
      title: "Outside",
      entryType: "lunch",
    });
    const endDate = shiftAppKey(farFuture, 1);
    const service = createService({
      getMealPlans: vi.fn()
        .mockResolvedValueOnce([moved, outside])
        .mockResolvedValueOnce([]),
    });
    services.set("meal-1", service);

    const { ensureRange, meals } = useMealPlans();
    const start = appDay(farFuture);
    const widerEnd = shiftAppDay(farFuture, 3);
    await ensureRange(start, widerEnd);
    expect(meals.value.map(entry => entry.id).sort()).toEqual(["12", "13"]);

    await ensureRange(start, shiftAppDay(farFuture, 1));
    expect(service.getMealPlans).toHaveBeenCalledWith(farFuture, endDate);
    expect(meals.value.map(entry => entry.id)).toEqual(["13"]);
  });

  it("coalesces concurrent ensureRange calls for the same key", async () => {
    let resolveFetch: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    const future = createEntry({ id: "8", date: farFuture });
    const service = createService({
      getMealPlans: vi.fn().mockImplementation(() => new Promise((resolve) => {
        resolveFetch = resolve;
      })),
    });
    services.set("meal-1", service);

    const { ensureRange, meals } = useMealPlans();
    const start = appDay(farFuture);
    const first = ensureRange(start, start);
    const second = ensureRange(start, start);

    expect(service.getMealPlans).toHaveBeenCalledTimes(1);
    resolveFetch?.([future]);
    await Promise.all([first, second]);

    expect(service.getMealPlans).toHaveBeenCalledTimes(1);
    expect(meals.value.map(entry => entry.id)).toContain("8");
  });

  it("keeps newer overlapping days when an older wide read finishes later", async () => {
    const wideStart = farFuture;
    const sharedDay = shiftAppKey(farFuture, 1);
    const wideOnlyDay = shiftAppKey(farFuture, 2);
    const wideEnd = wideOnlyDay;
    let resolveWide: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let resolveNarrow: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveWide = resolve;
        }))
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveNarrow = resolve;
        })),
    });
    services.set("meal-1", service);

    const { ensureRange, meals } = useMealPlans();
    const widePending = ensureRange(
      appDay(wideStart),
      appDay(wideEnd),
    );
    const narrowPending = ensureRange(
      appDay(sharedDay),
      appDay(sharedDay),
    );

    resolveNarrow?.([createEntry({ id: "shared", date: sharedDay, text: "new note" })]);
    await narrowPending;
    expect(meals.value.find(entry => entry.id === "shared")?.text).toBe("new note");

    resolveWide?.([
      createEntry({ id: "shared", date: sharedDay, text: "old note" }),
      createEntry({ id: "wide-only", date: wideOnlyDay, text: "wide day" }),
    ]);
    await widePending;

    expect(meals.value.find(entry => entry.id === "shared")?.text).toBe("new note");
    expect(meals.value.find(entry => entry.id === "wide-only")?.text).toBe("wide day");
    expect(service.getMealPlans).toHaveBeenCalledTimes(2);

    await ensureRange(
      appDay(sharedDay),
      appDay(sharedDay),
    );
    expect(service.getMealPlans).toHaveBeenCalledTimes(2);
    expect(meals.value.find(entry => entry.id === "shared")?.text).toBe("new note");
  });

  it("does not let an older wide read move a meal back after a newer read relocates it", async () => {
    const monday = farFuture;
    const tuesday = shiftAppKey(farFuture, 1);
    const wednesday = shiftAppKey(farFuture, 2);
    let resolveWide: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let resolveNarrow: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveWide = resolve;
        }))
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveNarrow = resolve;
        })),
    });
    services.set("meal-1", service);

    const { ensureRange, meals } = useMealPlans();
    const widePending = ensureRange(
      appDay(monday),
      appDay(wednesday),
    );
    const narrowPending = ensureRange(
      appDay(tuesday),
      appDay(tuesday),
    );

    resolveNarrow?.([createEntry({ id: "12", date: tuesday, title: "Moved" })]);
    await narrowPending;
    expect(meals.value.find(entry => entry.id === "12")?.date).toBe(tuesday);

    resolveWide?.([
      createEntry({ id: "12", date: monday, title: "Stale Monday" }),
      createEntry({ id: "wide-only", date: wednesday, title: "Wednesday meal" }),
    ]);
    await widePending;

    expect(meals.value.find(entry => entry.id === "12")?.date).toBe(tuesday);
    expect(meals.value.find(entry => entry.id === "12")?.title).toBe("Moved");
    expect(meals.value.find(entry => entry.id === "wide-only")?.date).toBe(wednesday);
    expect(meals.value.map(entry => entry.date)).not.toContain(monday);
  });

  it("lets an earlier wide read fill a day when its replacement read fails", async () => {
    const monday = farFuture;
    const tuesday = shiftAppKey(farFuture, 1);
    const wednesday = shiftAppKey(farFuture, 2);
    let resolveWide: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let rejectNarrow: ((error: Error) => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveWide = resolve;
        }))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => {
          rejectNarrow = reject;
        })),
    });
    services.set("meal-1", service);

    const { ensureRange, getRangeLoadError, meals } = useMealPlans();
    const widePending = ensureRange(
      appDay(monday),
      appDay(wednesday),
    );
    const narrowPending = ensureRange(
      appDay(tuesday),
      appDay(tuesday),
    );

    rejectNarrow?.(new Error("tuesday failed"));
    await narrowPending;
    expect(getRangeLoadError(
      appDay(tuesday),
      appDay(tuesday),
    )).toBe("tuesday failed");

    resolveWide?.([
      createEntry({ id: "20", date: monday, title: "Monday meal" }),
      createEntry({ id: "21", date: tuesday, title: "Tuesday from wide" }),
      createEntry({ id: "22", date: wednesday, title: "Wednesday meal" }),
    ]);
    await widePending;

    expect(meals.value.find(entry => entry.id === "21")?.date).toBe(tuesday);
    expect(meals.value.map(entry => entry.id).sort()).toEqual(["20", "21", "22"]);
    expect(service.getMealPlans).toHaveBeenCalledTimes(2);
  });

  it("retries a completed wide range when a replacement day read fails after it", async () => {
    const monday = farFuture;
    const tuesday = shiftAppKey(farFuture, 1);
    const wednesday = shiftAppKey(farFuture, 2);
    let resolveWide: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let rejectNarrow: ((error: Error) => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveWide = resolve;
        }))
        .mockImplementationOnce(() => new Promise((_resolve, reject) => {
          rejectNarrow = reject;
        }))
        .mockResolvedValueOnce([
          createEntry({ id: "30", date: monday, title: "Monday meal" }),
          createEntry({ id: "31", date: tuesday, title: "Tuesday recovered" }),
          createEntry({ id: "32", date: wednesday, title: "Wednesday meal" }),
        ]),
    });
    services.set("meal-1", service);

    const { ensureRange, meals } = useMealPlans();
    const widePending = ensureRange(
      appDay(monday),
      appDay(wednesday),
    );
    const narrowPending = ensureRange(
      appDay(tuesday),
      appDay(tuesday),
    );

    resolveWide?.([
      createEntry({ id: "30", date: monday, title: "Monday meal" }),
      createEntry({ id: "32", date: wednesday, title: "Wednesday meal" }),
    ]);
    await widePending;
    expect(meals.value.map(entry => entry.id).sort()).toEqual(["30", "32"]);

    rejectNarrow?.(new Error("tuesday failed"));
    await narrowPending;

    await vi.waitFor(() => expect(service.getMealPlans).toHaveBeenCalledTimes(3));
    await vi.waitFor(() =>
      expect(meals.value.find(entry => entry.id === "31")?.date).toBe(tuesday),
    );
    expect(meals.value.map(entry => entry.id).sort()).toEqual(["30", "31", "32"]);
  });

  it("fetches the tracked range when meal integrations become available", async () => {
    integrationsRef.value = [];
    const future = createEntry({ id: "11", date: farFuture });
    const service = createService({ getMealPlans: vi.fn().mockResolvedValue([future]) });
    services.set("meal-1", service);

    const { trackMealRange, meals } = useMealPlans();
    const start = appDay(farFuture);
    trackMealRange(ref({ start, end: start }));
    await nextTick();
    expect(service.getMealPlans).not.toHaveBeenCalled();

    integrationsRef.value = [createIntegration()];
    await nextTick();
    await vi.waitFor(() => expect(service.getMealPlans).toHaveBeenCalledWith(farFuture, farFuture));
    expect(meals.value.map(entry => entry.id)).toContain("11");
  });

  it("waits for the integration service before fetching a tracked range", async () => {
    const future = createEntry({ id: "12", date: farFuture });
    const service = createService({ getMealPlans: vi.fn().mockResolvedValue([future]) });

    const { trackMealRange, meals, getRangeLoadError } = useMealPlans();
    const start = appDay(farFuture);
    trackMealRange(ref({ start, end: start }));
    await nextTick();
    expect(getRangeLoadError(start, start)).toBeNull();

    services.set("meal-1", service);
    await nextTick();
    await vi.waitFor(() => expect(service.getMealPlans).toHaveBeenCalledWith(farFuture, farFuture));
    expect(meals.value.map(entry => entry.id)).toContain("12");
    expect(getRangeLoadError(start, start)).toBeNull();
  });

  it("loads ready meal integrations without waiting for failed peers", async () => {
    integrationsRef.value = [
      createIntegration({ id: "meal-1" }),
      createIntegration({ id: "meal-2", name: "Tandoor", service: "tandoor" }),
    ];
    const readyEntry = createEntry({ id: "21", date: farFuture, integrationId: "meal-1" });
    const peerEntry = createEntry({ id: "22", date: farFuture, integrationId: "meal-2" });
    const readyService = createService({ getMealPlans: vi.fn().mockResolvedValue([readyEntry]) });
    const peerService = createService({ getMealPlans: vi.fn().mockResolvedValue([peerEntry]) });
    services.set("meal-1", readyService);

    const { trackMealRange, meals } = useMealPlans();
    const start = appDay(farFuture);
    trackMealRange(ref({ start, end: start }));
    await vi.waitFor(() => expect(readyService.getMealPlans).toHaveBeenCalledWith(farFuture, farFuture));
    expect(peerService.getMealPlans).not.toHaveBeenCalled();
    expect(meals.value.map(entry => entry.id)).toEqual(["21"]);

    services.set("meal-2", peerService);
    await nextTick();
    await vi.waitFor(() => expect(peerService.getMealPlans).toHaveBeenCalledWith(farFuture, farFuture));
    expect(meals.value.map(entry => entry.id).sort()).toEqual(["21", "22"]);
  });

  it("rejects range responses that predate a meal mutation", async () => {
    const stale = createEntry({ id: "9", date: farFuture, title: "Stale" });
    const kept = createEntry({ id: "10", date: farFuture, title: "Kept", entryType: "lunch" });
    let resolveFetch: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveFetch = resolve;
        }))
        .mockResolvedValueOnce([kept]),
      deleteMealPlan: vi.fn().mockResolvedValue(undefined),
    });
    services.set("meal-1", service);

    const { ensureRange, deleteMeal, meals } = useMealPlans();
    const start = appDay(farFuture);
    const pendingRange = ensureRange(start, start);
    await deleteMeal(stale);
    resolveFetch?.([stale, kept]);
    await pendingRange;

    expect(meals.value.map(entry => entry.id)).toEqual(["10"]);
    expect(service.getMealPlans).toHaveBeenCalledTimes(2);
  });

  it("defers range refresh until a pending deletion settles", async () => {
    const stale = createEntry({ id: "14", date: farFuture, title: "Stale" });
    let resolveFetch: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let resolveDelete: (() => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveFetch = resolve;
        }))
        .mockResolvedValueOnce([]),
      deleteMealPlan: vi.fn().mockImplementation(() => new Promise<void>((resolve) => {
        resolveDelete = () => resolve();
      })),
    });
    services.set("meal-1", service);

    const { ensureRange, deleteMeal, meals } = useMealPlans();
    const start = appDay(farFuture);
    const pendingRange = ensureRange(start, start);
    const pendingDelete = deleteMeal(stale);
    await vi.waitFor(() => expect(service.deleteMealPlan).toHaveBeenCalled());

    resolveFetch?.([stale]);
    await pendingRange;
    expect(meals.value.map(entry => entry.id)).not.toContain("14");

    resolveDelete?.();
    await pendingDelete;
    await vi.waitFor(() => expect(service.getMealPlans).toHaveBeenCalledTimes(2));
    expect(meals.value.map(entry => entry.id)).not.toContain("14");
  });

  it("settles a deletion without waiting for deferred range reads", async () => {
    const stale = createEntry({ id: "17", date: farFuture, title: "Stale" });
    let resolveFetch: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let resolveDeferred: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let resolveDelete: (() => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveFetch = resolve;
        }))
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveDeferred = resolve;
        })),
      deleteMealPlan: vi.fn().mockImplementation(() => new Promise<void>((resolve) => {
        resolveDelete = () => resolve();
      })),
    });
    services.set("meal-1", service);

    const { ensureRange, deleteMeal, meals } = useMealPlans();
    const start = appDay(farFuture);
    const pendingRange = ensureRange(start, start);
    const pendingDelete = deleteMeal(stale);
    await vi.waitFor(() => expect(service.deleteMealPlan).toHaveBeenCalled());

    resolveFetch?.([stale]);
    await pendingRange;

    resolveDelete?.();
    await pendingDelete;
    await vi.waitFor(() => expect(service.getMealPlans).toHaveBeenCalledTimes(2));
    expect(meals.value.map(entry => entry.id)).not.toContain("17");

    resolveDeferred?.([]);
    await vi.waitFor(() => expect(meals.value.map(entry => entry.id)).not.toContain("17"));
  });

  it("does not let an obsolete range read clear a replacement read marker", async () => {
    const kept = createEntry({ id: "15", date: farFuture, title: "Kept", entryType: "lunch" });
    const stale = createEntry({ id: "16", date: farFuture, title: "Stale" });
    let resolveOriginal: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let resolveReplacement: ((entries: ReturnType<typeof createEntry>[]) => void) | undefined;
    let resolveDelete: (() => void) | undefined;
    const service = createService({
      getMealPlans: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveOriginal = resolve;
        }))
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveReplacement = resolve;
        })),
      deleteMealPlan: vi.fn().mockImplementation(() => new Promise<void>((resolve) => {
        resolveDelete = () => resolve();
      })),
    });
    services.set("meal-1", service);

    const { ensureRange, deleteMeal, meals } = useMealPlans();
    const start = appDay(farFuture);
    const originalRead = ensureRange(start, start);
    const pendingDelete = deleteMeal(stale);
    await vi.waitFor(() => expect(service.deleteMealPlan).toHaveBeenCalled());
    ensureRange(start, start);

    resolveDelete?.();
    await vi.waitFor(() => expect(service.getMealPlans).toHaveBeenCalledTimes(2));

    resolveOriginal?.([stale, kept]);
    await originalRead;
    expect(service.getMealPlans).toHaveBeenCalledTimes(2);

    resolveReplacement?.([kept]);
    await pendingDelete;
    expect(meals.value.map(entry => entry.id)).toEqual(["15"]);
    expect(service.getMealPlans).toHaveBeenCalledTimes(2);
  });

  it("syncs the integration after adding ingredients when it also handles shopping", async () => {
    integrationsRef.value = [
      createIntegration({ types: ["shopping", "meal"] }),
      createIntegration({ id: "shop-1", types: ["shopping"] }),
    ];
    const service = createService();
    services.set("meal-1", service);

    const { addRecipeToShoppingList } = useMealPlans();
    const ingredients = [{ id: "ing-1", title: null, text: "1 cup flour", integrationData: { referenceId: "ing-1" } }];
    await addRecipeToShoppingList("meal-1", "list-1", "recipe-1", ingredients);

    expect(service.addRecipeToShoppingList).toHaveBeenCalledWith("list-1", "recipe-1", ingredients);
    expect(triggerImmediateSyncFn).toHaveBeenCalledTimes(1);
    expect(triggerImmediateSyncFn).toHaveBeenCalledWith("meal-1");
  });

  it("does not sync after adding ingredients when shopping is not enabled on the integration", async () => {
    const service = createService();
    services.set("meal-1", service);

    const { addRecipeToShoppingList } = useMealPlans();
    await addRecipeToShoppingList("meal-1", "list-1", "recipe-1");

    expect(service.addRecipeToShoppingList).toHaveBeenCalledWith("list-1", "recipe-1", undefined);
    expect(triggerImmediateSyncFn).not.toHaveBeenCalled();
  });
});
