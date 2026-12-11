import { fromDate, parseDate, toCalendarDate } from "@internationalized/date";
import { afterEach, describe, expect, it } from "vitest";

import { createDemoSeed, getDemoCalendarEvent, resolveDemoAssetUrl, resolveEmbeddedUser } from "../../../../app/lib/demo";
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
