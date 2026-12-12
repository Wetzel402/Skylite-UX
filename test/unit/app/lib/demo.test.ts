import { fromDate, parseDate, toCalendarDate } from "@internationalized/date";
import { afterEach, describe, expect, it } from "vitest";

import {
  createDemoSeed,
  getDemoCalendarEvent,
  rebuildDemoShiftCalendarEvents,
  resolveDemoAssetUrl,
  resolveEmbeddedUser,
} from "../../../../app/lib/demo";
import { getBrowserTimezone, isTimezoneRegistered, setBrowserTimezone, setTimezoneRegistered } from "~/types/global";

function registerTimezone(timezone: string) {
  setTimezoneRegistered(true);
  setBrowserTimezone(timezone);
}

describe("resolveDemoAssetUrl", () => {
  it("resolves fixture paths once for a non-root base URL", () => {
    const base = "/Skylite-UX/demo/";
    const resolved = resolveDemoAssetUrl("demo/recipes/sheet-pan-chicken.jpeg", base);

    expect(resolved).toBe("/Skylite-UX/demo/demo/recipes/sheet-pan-chicken.jpeg");
    expect(resolveDemoAssetUrl(resolved, base)).toBe(resolved);
  });

  it("preserves absolute HTTP URLs", () => {
    expect(resolveDemoAssetUrl("https://cdn.example/recipe.jpg", "/demo/")).toBe("https://cdn.example/recipe.jpg");
  });
});

describe("resolveEmbeddedUser", () => {
  it("overlays name avatar and color from the canonical user", () => {
    const usersById = new Map([
      ["demo-user-john", {
        id: "demo-user-john",
        name: "Jonathan",
        email: null,
        avatar: "https://example.com/john.png",
        color: "#111111",
        todoOrder: 0,
        createdAt: new Date("2026-06-01T12:00:00.000Z"),
        updatedAt: new Date("2026-06-01T12:00:00.000Z"),
      }],
    ]);

    expect(resolveEmbeddedUser(
      { id: "demo-user-john", name: "John", avatar: null, color: "#0ea5e9" },
      usersById,
    )).toEqual({
      id: "demo-user-john",
      name: "Jonathan",
      avatar: "https://example.com/john.png",
      color: "#111111",
    });
  });

  it("keeps the embedded snapshot when the user is missing", () => {
    const embedded = { id: "missing", name: "Ghost", avatar: null, color: "#000000" };
    expect(resolveEmbeddedUser(embedded, new Map())).toEqual(embedded);
  });
});

describe("createDemoSeed", () => {
  const previousTimezone = getBrowserTimezone();
  const previousRegistered = isTimezoneRegistered();

  afterEach(() => {
    setBrowserTimezone(previousTimezone ?? "");
    setTimezoneRegistered(previousRegistered);
  });

  it("hydrates nested event users from the canonical users collection", () => {
    registerTimezone("America/Chicago");
    const seed = createDemoSeed(new Date("2026-12-07T18:00:00Z"));
    const john = seed.users.find(user => user.id === "demo-user-john");
    const embeddedJohn = seed.calendarEvents
      .flatMap(event => event.users ?? [])
      .find(user => user.id === "demo-user-john");

    expect(john).toBeDefined();
    expect(embeddedJohn).toMatchObject({
      id: "demo-user-john",
      name: john!.name,
      avatar: john!.avatar,
      color: john!.color,
    });
  });

  it("returns seeded Swim lessons users from getDemoCalendarEvent", () => {
    registerTimezone("America/Chicago");
    const seed = createDemoSeed(new Date("2026-12-07T18:00:00Z"));
    const swim = getDemoCalendarEvent("demo-event-swim-1", seed.calendarEvents);

    expect(swim?.title).toBe("Swim lessons");
    expect(swim?.users?.map(user => user.id).sort()).toEqual([
      "demo-user-emma",
      "demo-user-john",
      "demo-user-liam",
    ]);
  });

  it("returns updated title description users location and schedule after a demo event patch", () => {
    registerTimezone("America/Chicago");
    const seed = createDemoSeed(new Date("2026-12-07T18:00:00Z"));
    const updatedEvents = seed.calendarEvents.map((event) => {
      if (event.id !== "demo-event-swim-1")
        return event;
      return {
        ...event,
        title: "Swim practice",
        description: "John only",
        location: "Indoor Pool",
        allDay: true,
        start: "2026-12-08T06:00:00.000Z",
        end: "2026-12-09T06:00:00.000Z",
        users: event.users?.filter(user => user.id === "demo-user-john"),
      };
    });
    const swim = getDemoCalendarEvent("demo-event-swim-1", updatedEvents);

    expect(swim?.title).toBe("Swim practice");
    expect(swim?.description).toBe("John only");
    expect(swim?.location).toBe("Indoor Pool");
    expect(swim?.allDay).toBe(true);
    expect(swim?.start).toBe("2026-12-08T06:00:00.000Z");
    expect(swim?.end).toBe("2026-12-09T06:00:00.000Z");
    expect(swim?.users?.map(user => user.id)).toEqual(["demo-user-john"]);
  });

  it("overlays meal recipe summaries from the canonical recipes collection", () => {
    registerTimezone("America/Chicago");
    const seed = createDemoSeed(new Date("2026-12-07T18:00:00Z"));
    const recipe = seed.recipes.find(item => item.slug === "lemon-garlic-salmon");
    const meal = seed.integrationMealPlans["demo-integration-mealie"]
      ?.find(item => item.recipe?.slug === "lemon-garlic-salmon");

    expect(recipe?.totalTime).toBe("30 minutes");
    expect(meal?.recipe?.totalTime).toBe(recipe?.totalTime);
  });

  it("shifts fixture dates relative to today", () => {
    registerTimezone("America/Chicago");
    const seed = createDemoSeed(new Date("2026-12-07T18:00:00Z"));

    expect(seed.users).toHaveLength(4);
    expect(seed.users.map(user => user.id)).toEqual([
      "demo-user-john",
      "demo-user-jane",
      "demo-user-emma",
      "demo-user-liam",
    ]);
    expect(seed.integrations.map(item => item.id)).toEqual([
      "demo-integration-ical",
      "demo-integration-shifts",
      "demo-integration-mealie",
    ]);
    expect(seed.recipes.length).toBeGreaterThan(0);
    expect(seed.recipes.some(recipe => recipe.slug === "sheet-pan-chicken")).toBe(true);
    expect(seed.users.every(user => typeof user.avatar === "string" && user.avatar.includes("ui-avatars.com"))).toBe(true);
    expect(
      seed.calendarEvents
        .flatMap(event => event.users ?? [])
        .every(user => typeof user.avatar === "string" && user.avatar.includes("ui-avatars.com")),
    ).toBe(true);
    expect(seed.calendarEvents.some(event => String(event.start).startsWith("2026-12-07"))).toBe(true);
    expect(seed.todos.some(todo => String(todo.dueDate).startsWith("2026-12"))).toBe(true);
    expect(seed.integrationMealPlans["demo-integration-mealie"]?.[0]?.date).toBe("2026-12-07");

    const recipe = seed.recipes.find(item => item.slug === "sheet-pan-chicken");
    const meal = seed.integrationMealPlans["demo-integration-mealie"]?.find(item => item.recipe?.slug === "sheet-pan-chicken");
    expect(recipe?.imageUrl).toBe("/demo/recipes/sheet-pan-chicken.jpeg");
    expect(meal?.recipe?.imageUrl).toBe(recipe?.imageUrl);
  });

  it("places the anchor meal on Chicago calendar day across a UTC midnight boundary", () => {
    registerTimezone("America/Chicago");
    const seed = createDemoSeed(new Date("2026-12-09T02:00:00Z"));
    expect(seed.integrationMealPlans["demo-integration-mealie"]?.[0]?.date).toBe("2026-12-08");
  });

  it("places the anchor meal on Tokyo calendar day for the same UTC instant", () => {
    registerTimezone("Asia/Tokyo");
    const seed = createDemoSeed(new Date("2026-12-09T02:00:00Z"));
    expect(seed.integrationMealPlans["demo-integration-mealie"]?.[0]?.date).toBe("2026-12-09");
  });

  it("keeps meal and Park day six calendar days apart under Pacific/Kiritimati", () => {
    registerTimezone("Pacific/Kiritimati");
    const seed = createDemoSeed(new Date("2026-12-08T12:00:00Z"));
    const mealDate = seed.integrationMealPlans["demo-integration-mealie"]?.[0]?.date;
    const park = seed.calendarEvents.find(event => event.title === "Park day");

    expect(mealDate).toBe("2026-12-09");
    expect(String(park?.start)).toBe("2026-12-15T00:00:00.000Z");

    const zone = "Pacific/Kiritimati";
    const meal = parseDate(String(mealDate));
    const parkDay = toCalendarDate(fromDate(new Date(String(park?.start)), zone));
    const mealUtc = Date.UTC(meal.year, meal.month - 1, meal.day);
    const parkUtc = Date.UTC(parkDay.year, parkDay.month - 1, parkDay.day);
    expect(Math.round((parkUtc - mealUtc) / 86_400_000)).toBe(6);
  });
});

describe("rebuildDemoShiftCalendarEvents", () => {
  const previousTimezone = getBrowserTimezone();
  const previousRegistered = isTimezoneRegistered();

  afterEach(() => {
    setBrowserTimezone(previousTimezone ?? "");
    setTimezoneRegistered(previousRegistered);
  });

  it("skips Chicago spring-forward gap slots and keeps the prior day", () => {
    registerTimezone("America/Chicago");
    const integrationId = "demo-integration-shifts-dst";
    const store = {
      users: [],
      todoColumns: [],
      todos: [],
      shoppingLists: [],
      calendarEvents: [],
      integrations: [{
        id: integrationId,
        name: "DST Shifts",
        types: ["calendar"],
        service: "shifts",
        apiKey: null,
        baseUrl: null,
        icon: null,
        enabled: true,
        settings: { eventColor: "#f59e0b" },
        createdAt: new Date("2027-01-01T00:00:00.000Z"),
        updatedAt: new Date("2027-01-01T00:00:00.000Z"),
      }],
      integrationCalendarEvents: {},
      integrationShoppingLists: {},
      integrationMealPlans: {},
      shiftsRotations: {
        [integrationId]: [{
          id: "dst-rotation",
          name: "Gap slot",
          cycleDays: 1,
          color: "#f59e0b",
          order: 0,
          slots: [{
            id: "dst-slot",
            dayIndex: 0,
            startTime: "02:30",
            endTime: "03:00",
            label: "Gap shift",
            color: null,
            order: 0,
          }],
          _count: { slots: 1, assignments: 1 },
        }],
      },
      shiftsAssignments: {
        [integrationId]: [{
          id: "dst-assignment",
          userId: null,
          shiftRotationId: "dst-rotation",
          startDate: "2027-03-01",
          endDate: "2027-03-20",
          user: null,
          shiftRotation: {
            id: "dst-rotation",
            name: "Gap slot",
            cycleDays: 1,
            color: "#f59e0b",
          },
        }],
      },
      recipes: [],
    };

    rebuildDemoShiftCalendarEvents(store, new Date("2027-03-14T12:00:00Z"));
    const events = store.integrationCalendarEvents[integrationId] ?? [];
    const zone = "America/Chicago";
    const byLocalDay = (year: number, month: number, day: number) =>
      events.filter((event) => {
        const local = toCalendarDate(fromDate(new Date(event.start), zone));
        return local.year === year && local.month === month && local.day === day;
      });

    expect(events.every(event => new Date(event.end).getTime() > new Date(event.start).getTime())).toBe(true);
    expect(byLocalDay(2027, 3, 14)).toHaveLength(0);

    const prior = byLocalDay(2027, 3, 13);
    expect(prior).toHaveLength(1);
    expect(new Date(prior[0]!.start).toISOString()).toBe("2027-03-13T08:30:00.000Z");
    expect(new Date(prior[0]!.end).toISOString()).toBe("2027-03-13T09:00:00.000Z");
  });
});
