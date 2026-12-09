import { differenceInCalendarDays, parseISO } from "date-fns";
import { afterEach, describe, expect, it } from "vitest";

import { createDemoSeed, resolveDemoAssetUrl } from "../../../../app/lib/demo";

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

describe("createDemoSeed", () => {
  it("shifts fixture dates relative to today", () => {
    const seed = createDemoSeed(new Date(2026, 11, 7, 12, 0, 0));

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

  describe("Pacific/Kiritimati", () => {
    const previousTz = process.env.TZ;

    afterEach(() => {
      if (previousTz === undefined)
        delete process.env.TZ;
      else
        process.env.TZ = previousTz;
    });

    it("keeps meal and Park day six calendar days apart", () => {
      process.env.TZ = "Pacific/Kiritimati";
      const seed = createDemoSeed(new Date(2026, 11, 9, 12, 0, 0));
      const mealDate = seed.integrationMealPlans["demo-integration-mealie"]?.[0]?.date;
      const park = seed.calendarEvents.find(event => event.title === "Park day");

      expect(mealDate).toBe("2026-12-09");
      expect(String(park?.start)).toBe("2026-12-15T00:00:00.000Z");
      expect(differenceInCalendarDays(parseISO(String(park?.start)), parseISO(mealDate!))).toBe(6);
    });
  });
});
