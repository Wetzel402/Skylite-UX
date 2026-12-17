import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery, readBody } from "h3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MealPlanEntry } from "~/types/integrations";
import type { TandoorMealPlan, TandoorRecipe, TandoorRecipeOverview, TandoorShoppingListEntry } from "~~/server/integrations/tandoor/types";

import { createTandoorService } from "~/integrations/tandoor/tandoor";

vi.mock("consola", () => ({
  consola: { warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const rawFetch = vi.fn();
const cleanups: Array<() => void> = [];

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function requestBody(call: number) {
  return JSON.parse(String((rawFetch.mock.calls[call] as [string, RequestInit])[1].body));
}

function requestUrl(call: number) {
  return (rawFetch.mock.calls[call] as [string, RequestInit])[0];
}

const recipeOverview: TandoorRecipeOverview = {
  id: 7,
  name: "Soup",
  description: "",
  image: "http://tandoor/media/recipes/soup.jpg",
  servings: 4,
  servings_text: "bowls",
  working_time: 15,
  waiting_time: 30,
};

function plan(overrides: Partial<TandoorMealPlan> = {}): TandoorMealPlan {
  return {
    id: 10,
    title: "",
    recipe: recipeOverview,
    servings: "4.0000",
    note: "Warm",
    from_date: "2026-11-05T12:00:00-06:00",
    to_date: "2026-11-05T12:00:00-06:00",
    meal_type: { id: 3, name: "Dinner", order: 2 },
    ...overrides,
  };
}

describe("Tandoor meal planning", () => {
  beforeEach(() => {
    rawFetch.mockReset();
    vi.stubGlobal("fetch", rawFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    cleanups.splice(0).forEach(cleanup => cleanup());
  });

  const service = () => createTandoorService("int-1", "key", "http://tandoor", ["shopping", "meal"]);

  it("loads every page of meal plans and maps them to entries", async () => {
    const queries: Record<string, unknown>[] = [];
    cleanups.push(registerEndpoint("/api/integrations/tandoor/meal-plan/", (event) => {
      const query = getQuery(event);
      queries.push(query);
      return query.page === "1"
        ? { results: [plan()], next: "page-2" }
        : {
            results: [plan({ id: 11, recipe: null, title: "Eating out", note: "", meal_type: { id: 9, name: "Brunch", order: 5 } })],
            next: null,
          };
    }));

    const entries = await service().getMealPlans("2026-11-01", "2026-11-30");

    expect(queries).toEqual([
      { integrationId: "int-1", from_date: "2026-11-01", to_date: "2026-12-31", page_size: "100", page: "1" },
      { integrationId: "int-1", from_date: "2026-11-01", to_date: "2026-12-31", page_size: "100", page: "2" },
    ]);
    expect(entries).toEqual([
      {
        id: "10",
        integrationId: "int-1",
        date: "2026-11-05",
        entryType: "dinner",
        title: "Soup",
        text: "Warm",
        recipe: {
          id: "7",
          slug: "7",
          name: "Soup",
          description: null,
          imageUrl: "/api/integrations/tandoor/media/recipes/soup.jpg?integrationId=int-1",
          totalTime: "45 minutes",
        },
        integrationData: {
          mealTypeId: 3,
        },
      },
      expect.objectContaining({ id: "11", entryType: "dinner", title: "Eating out", recipe: null }),
    ]);
  });

  it("keeps overnight meals that start on the requested day", async () => {
    cleanups.push(registerEndpoint("/api/integrations/tandoor/meal-plan/", (event) => {
      expect(getQuery(event)).toMatchObject({ from_date: "2026-06-10", to_date: "2026-07-11" });
      return {
        results: [
          plan({
            id: 12,
            title: "Overnight",
            recipe: null,
            from_date: "2026-06-10T19:30:00-06:00",
            to_date: "2026-06-11T08:00:00-06:00",
          }),
          plan({
            id: 13,
            title: "Next day",
            recipe: null,
            from_date: "2026-06-11T08:00:00-06:00",
            to_date: "2026-06-11T08:00:00-06:00",
          }),
        ],
        next: null,
      };
    }));

    const entries = await service().getMealPlans("2026-06-10", "2026-06-10");

    expect(entries).toEqual([
      expect.objectContaining({ id: "12", date: "2026-06-10", title: "Overnight" }),
    ]);
  });

  it("keeps multi-day plans that start in the range but end after it", async () => {
    cleanups.push(registerEndpoint("/api/integrations/tandoor/meal-plan/", (event) => {
      const query = getQuery(event);
      const plans = [
        plan({ id: 20, title: "Spring break", recipe: null, from_date: "2027-03-30T08:00:00-05:00", to_date: "2027-04-05T08:00:00-05:00" }),
        plan({ id: 21, title: "Started before range", recipe: null, from_date: "2027-02-25T08:00:00-06:00", to_date: "2027-03-02T08:00:00-06:00" }),
      ];
      return {
        results: plans.filter(p => p.to_date.slice(0, 10) >= String(query.from_date) && p.to_date.slice(0, 10) <= String(query.to_date)),
        next: null,
      };
    }));

    const entries = await service().getMealPlans("2027-03-01", "2027-03-31");

    expect(entries).toEqual([
      expect.objectContaining({ id: "20", date: "2027-03-30", title: "Spring break" }),
    ]);
  });

  it("matches an existing meal type by name and saves the recipe with its servings", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ id: 3, name: " dinner ", order: 2, time: "17:30:00" }] }))
      .mockResolvedValueOnce(json({ ...recipeOverview, steps: [] }))
      .mockResolvedValueOnce(json(plan()));

    const created = await service().createMealPlan({
      date: "2026-11-05",
      entryType: "dinner",
      title: "",
      text: "",
      recipeId: "7",
    });

    expect(rawFetch).toHaveBeenCalledTimes(3);
    expect(requestUrl(2)).toBe("/api/integrations/tandoor/meal-plan/?integrationId=int-1");
    expect(requestBody(2)).toEqual({
      title: "",
      recipe: { id: 7, name: "Soup" },
      servings: 4,
      note: "",
      from_date: "2026-11-05T17:30",
      to_date: "2026-11-05T17:30",
      meal_type: { id: 3, name: " dinner " },
    });
    expect(created.id).toBe("10");
  });

  it("saves and returns a distinct note on a recipe-backed meal", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ id: 3, name: "Dinner", order: 2, time: "17:30:00" }] }))
      .mockResolvedValueOnce(json({ ...recipeOverview, steps: [] }))
      .mockResolvedValueOnce(json(plan({ note: "No onions" })));

    const created = await service().createMealPlan({
      date: "2026-11-05",
      entryType: "dinner",
      title: "",
      text: "No onions",
      recipeId: "7",
    });

    expect(requestBody(2)).toMatchObject({
      recipe: { id: 7, name: "Soup" },
      note: "No onions",
    });
    expect(created.text).toBe("No onions");
    expect(created.recipe?.id).toBe("7");
  });

  it("updates a recipe-backed meal without dropping its note", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ id: 3, name: "Dinner", order: 2, time: "18:00:00" }] }))
      .mockResolvedValueOnce(json(plan({ note: "Warm" })))
      .mockResolvedValueOnce(json(plan({ note: "No onions" })));

    const entry: MealPlanEntry = {
      id: "10",
      integrationId: "int-1",
      date: "2026-11-05",
      entryType: "dinner",
      title: "Soup",
      text: "Warm",
      recipe: { id: "7", slug: "7", name: "Soup", description: null, imageUrl: null, totalTime: null },
      integrationData: {
        mealTypeId: 3,
      },
    };

    const updated = await service().updateMealPlan(entry, {
      date: "2026-11-05",
      entryType: "dinner",
      title: "",
      text: "No onions",
      recipeId: "7",
    });

    expect((rawFetch.mock.calls[2] as [string, RequestInit])[1].method).toBe("PATCH");
    expect(requestBody(2)).toMatchObject({
      recipe: { id: 7, name: "Soup" },
      note: "No onions",
    });
    expect(updated.text).toBe("No onions");
    expect(updated.recipe?.id).toBe("7");
  });

  it("uses the slot fallback without changing an existing meal type that has no time", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ id: 3, name: "Dinner", order: 2, time: null }] }))
      .mockResolvedValueOnce(json(plan({ recipe: null, title: "Leftovers" })));

    await service().createMealPlan({ date: "2026-11-05", entryType: "dinner", title: "Leftovers", text: "", recipeId: null });

    expect(rawFetch).toHaveBeenCalledTimes(2);
    expect(requestUrl(1)).toBe("/api/integrations/tandoor/meal-plan/?integrationId=int-1");
    expect(requestBody(1)).toMatchObject({
      from_date: "2026-11-05T18:00",
      to_date: "2026-11-05T18:00",
      meal_type: { id: 3, name: "Dinner" },
    });
  });

  it("creates a missing meal type before saving a free-text meal", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ id: 3, name: "Dinner", order: 2 }] }))
      .mockResolvedValueOnce(json({ id: 5, name: "Lunch", order: 1, time: "12:00:00" }))
      .mockResolvedValueOnce(json(plan({ recipe: null, title: "Leftovers", meal_type: { id: 5, name: "Lunch", order: 1 } })));

    const created = await service().createMealPlan({
      date: "2026-11-06",
      entryType: "lunch",
      title: "Leftovers",
      text: "Fridge",
      recipeId: null,
    });

    expect(requestUrl(1)).toBe("/api/integrations/tandoor/meal-type/?integrationId=int-1");
    expect(requestBody(1)).toEqual({ name: "Lunch", order: 1, time: "12:00" });
    expect(requestBody(2)).toMatchObject({
      title: "Leftovers",
      recipe: null,
      servings: 1,
      note: "Fridge",
      from_date: "2026-11-06T12:00",
      meal_type: { id: 5, name: "Lunch" },
    });
    expect(created.entryType).toBe("lunch");
  });

  it("keeps the current servings and duration when moving an unchanged recipe meal", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ id: 3, name: "Dinner", order: 2, time: "18:00:00" }] }))
      .mockResolvedValueOnce(json(plan({
        servings: 4,
        from_date: "2026-11-05T19:30:00-06:00",
        to_date: "2026-11-06T09:00:00-06:00",
      })))
      .mockResolvedValueOnce(json(plan({
        servings: 4,
        from_date: "2026-11-07T18:00:00-06:00",
        to_date: "2026-11-08T07:30:00-06:00",
      })));

    const entry: MealPlanEntry = {
      id: "10",
      integrationId: "int-1",
      date: "2026-11-05",
      entryType: "dinner",
      title: "Soup",
      text: "",
      recipe: { id: "7", slug: "7", name: "Soup", description: null, imageUrl: null, totalTime: null },
      integrationData: {
        mealTypeId: 3,
      },
    };

    await service().updateMealPlan(entry, { date: "2026-11-07", entryType: "dinner", title: "", text: "", recipeId: "7" });

    expect(rawFetch).toHaveBeenCalledTimes(3);
    expect(requestUrl(1)).toBe("/api/integrations/tandoor/meal-plan/10/?integrationId=int-1");
    expect((rawFetch.mock.calls[1] as [string, RequestInit])[1]?.method).toBeUndefined();
    expect(requestUrl(2)).toBe("/api/integrations/tandoor/meal-plan/10/?integrationId=int-1");
    expect((rawFetch.mock.calls[2] as [string, RequestInit])[1].method).toBe("PATCH");
    expect(requestBody(2)).toMatchObject({
      recipe: { id: 7, name: "Soup" },
      servings: 4,
      from_date: "2026-11-07T18:00",
      to_date: "2026-11-08T07:30",
    });
  });

  it("preserves duration from the current provider record for non-recipe meals", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ id: 3, name: "Dinner", order: 2, time: "18:00:00" }] }))
      .mockResolvedValueOnce(json(plan({
        recipe: null,
        title: "Leftovers",
        servings: 1,
        from_date: "2026-11-05T18:00:00-06:00",
        to_date: "2026-11-06T07:30:00-06:00",
      })))
      .mockResolvedValueOnce(json(plan({
        recipe: null,
        title: "Leftovers",
        servings: 1,
        from_date: "2026-11-07T18:00:00-06:00",
        to_date: "2026-11-08T07:30:00-06:00",
      })));

    const entry: MealPlanEntry = {
      id: "10",
      integrationId: "int-1",
      date: "2026-11-05",
      entryType: "dinner",
      title: "Leftovers",
      text: "",
      recipe: null,
      integrationData: {
        mealTypeId: 3,
      },
    };

    await service().updateMealPlan(entry, {
      date: "2026-11-07",
      entryType: "dinner",
      title: "Leftovers",
      text: "",
      recipeId: null,
    });

    expect(requestUrl(1)).toBe("/api/integrations/tandoor/meal-plan/10/?integrationId=int-1");
    expect(requestBody(2)).toMatchObject({
      recipe: null,
      from_date: "2026-11-07T18:00",
      to_date: "2026-11-08T07:30",
    });
    expect(requestBody(2)).not.toHaveProperty("servings");
  });

  it("omits schedule fields when only the title changes", async () => {
    rawFetch
      .mockResolvedValueOnce(json({
        results: [{ id: 3, name: "Dinner", order: 2, time: "18:00:00" }],
        next: "https://tandoor.example.com/api/meal-type/?page=2",
      }))
      .mockResolvedValueOnce(json({
        results: [{ id: 9, name: "Brunch", order: 5, time: "10:30:00" }],
        next: null,
      }))
      .mockResolvedValueOnce(json(plan({
        title: "Updated",
        meal_type: { id: 9, name: "Brunch", order: 5 },
        from_date: "2026-11-05T10:30:00-06:00",
        to_date: "2026-11-05T10:30:00-06:00",
      })));

    const entry: MealPlanEntry = {
      id: "10",
      integrationId: "int-1",
      date: "2026-11-05",
      entryType: "dinner",
      title: "Eating out",
      text: "",
      recipe: null,
      integrationData: {
        mealTypeId: 9,
      },
    };

    await service().updateMealPlan(entry, {
      date: "2026-11-05",
      entryType: "dinner",
      title: "Updated",
      text: "",
      recipeId: null,
    });

    expect(requestUrl(0)).toContain("meal-type/?page_size=100&page=1");
    expect(requestUrl(1)).toContain("meal-type/?page_size=100&page=2");
    expect(requestBody(2)).toEqual({
      title: "Updated",
      recipe: null,
      note: "",
      meal_type: { id: 9, name: "Brunch" },
    });
  });

  it("loads a meal type by id when it is missing from the meal-type pages", async () => {
    rawFetch
      .mockResolvedValueOnce(json({
        results: [{ id: 3, name: "Dinner", order: 2, time: "18:00:00" }],
        next: null,
      }))
      .mockResolvedValueOnce(json({ id: 9, name: "Brunch", order: 5, time: "10:30:00" }))
      .mockResolvedValueOnce(json(plan({
        title: "Updated",
        meal_type: { id: 9, name: "Brunch", order: 5 },
        from_date: "2026-11-05T10:30:00-06:00",
        to_date: "2026-11-05T10:30:00-06:00",
      })));

    const entry: MealPlanEntry = {
      id: "10",
      integrationId: "int-1",
      date: "2026-11-05",
      entryType: "dinner",
      title: "Eating out",
      text: "",
      recipe: null,
      integrationData: {
        mealTypeId: 9,
      },
    };

    await service().updateMealPlan(entry, {
      date: "2026-11-05",
      entryType: "dinner",
      title: "Updated",
      text: "",
      recipeId: null,
    });

    expect(requestUrl(1)).toBe("/api/integrations/tandoor/meal-type/9/?integrationId=int-1");
    expect(requestBody(2)).toMatchObject({ meal_type: { id: 9, name: "Brunch" } });
  });

  it("maps recipe steps, section headers and ingredients", async () => {
    const recipe: TandoorRecipe = {
      ...recipeOverview,
      steps: [
        {
          id: 2,
          name: "Simmer",
          instruction: "Cook for 30 minutes.",
          order: 2,
          ingredients: [
            { id: 23, food: { id: 3, name: "salt", plural_name: null }, unit: null, amount: 0, note: "to taste", original_text: null, is_header: false, no_amount: true, order: 1 },
          ],
        },
        {
          id: 1,
          name: "",
          instruction: "Chop the onions.",
          order: 1,
          ingredients: [
            { id: 11, food: null, unit: null, amount: 0, note: "Base", original_text: null, is_header: true, no_amount: true, order: 0 },
            { id: 12, food: { id: 1, name: "onion", plural_name: "onions" }, unit: { id: 1, name: "cup", plural_name: null }, amount: "2.0000", note: null, original_text: null, is_header: false, no_amount: false, order: 1 },
            { id: 13, food: null, unit: null, amount: 0, note: null, original_text: "a splash of oil", is_header: false, no_amount: true, order: 2 },
          ],
        },
      ],
    };
    rawFetch.mockResolvedValueOnce(json(recipe));

    const mapped = await service().getRecipe("7");

    expect(requestUrl(0)).toBe("/api/integrations/tandoor/recipe/7/?integrationId=int-1");
    expect(mapped).toMatchObject({
      servings: "4 bowls",
      prepTime: "15 minutes",
      cookTime: "30 minutes",
      totalTime: "45 minutes",
      ingredients: [
        { id: "12", title: "Base", text: "2 cup onion", integrationData: { id: 12 } },
        { id: "13", title: null, text: "a splash of oil", integrationData: { id: 13 } },
        { id: "23", title: null, text: "salt to taste", integrationData: { id: 23 } },
      ],
      instructions: [
        { id: "1", title: null, text: "Chop the onions." },
        { id: "2", title: "Simmer", text: "Cook for 30 minutes." },
      ],
    });
  });

  it("searches recipes, keeps only media images and picks a random recipe", async () => {
    rawFetch
      .mockResolvedValueOnce(json({ results: [{ ...recipeOverview, image: "https://cdn.example.com/soup.jpg" }] }))
      .mockResolvedValueOnce(json({ results: [recipeOverview] }));

    const results = await service().searchRecipes("soup");
    const random = await service().getRandomRecipe();

    expect(results).toEqual([expect.objectContaining({ id: "7", imageUrl: null })]);
    expect(random).toMatchObject({ id: "7", name: "Soup" });
    expect(requestUrl(1)).toContain("random=true");
  });

  it("loads every page of shopping list entries", async () => {
    const queries: Record<string, unknown>[] = [];
    const entry = (id: number, name: string): TandoorShoppingListEntry => ({
      id,
      list_recipe: null,
      food: { id, name, plural_name: name },
      unit: null,
      amount: 1,
      order: id,
      checked: false,
    });
    cleanups.push(registerEndpoint("/api/integrations/tandoor/shopping-list-entry/", (event) => {
      const query = getQuery(event);
      queries.push(query);
      return query.page === "1"
        ? { results: [entry(1, "onion")], next: "page-2" }
        : { results: [entry(2, "salt")], next: null };
    }));

    const lists = await service().getShoppingLists();

    expect(queries).toEqual([
      { integrationId: "int-1", page_size: "100", page: "1" },
      { integrationId: "int-1", page_size: "100", page: "2" },
    ]);
    expect(lists).toEqual([
      expect.objectContaining({
        id: "default",
        name: "Shopping List",
        items: [
          expect.objectContaining({ id: "1", name: "onion" }),
          expect.objectContaining({ id: "2", name: "salt" }),
        ],
        _count: { items: 2 },
      }),
    ]);
  });

  it("adds the selected ingredients to the single Tandoor shopping list", async () => {
    rawFetch.mockResolvedValueOnce(json({ msg: "added" }));

    await expect(service().getShoppingListOptions()).resolves.toEqual([{ id: "default", name: "Shopping List" }]);
    await service().addRecipeToShoppingList("default", "7", [
      { id: "12", title: null, text: "2 cup onion", integrationData: { id: 12 } },
      { id: "x", title: null, text: "no id" },
    ]);

    expect(requestUrl(0)).toBe("/api/integrations/tandoor/recipe/7/shopping/?integrationId=int-1");
    expect(requestBody(0)).toEqual({ ingredients: [12] });
  });

  it("includes unit changes in shopping item updates and omits unit for checked-only toggles", async () => {
    const bodies: unknown[] = [];
    const updated: TandoorShoppingListEntry = {
      id: 1,
      list_recipe: null,
      food: { id: 1, name: "flour", plural_name: "flour" },
      unit: { id: 2, name: "g", plural_name: "g" },
      amount: 1,
      order: 1,
      checked: false,
    };
    cleanups.push(registerEndpoint("/api/integrations/tandoor/shopping-list-entry/1/", {
      method: "PATCH",
      handler: async (event) => {
        bodies.push(await readBody(event));
        return { ...updated, checked: bodies.length > 1 };
      },
    }));

    const shopping = service();
    await shopping.updateShoppingListItem("1", { unit: "g" });
    await shopping.toggleItem("1", true);

    expect(bodies).toEqual([{ unit: { name: "g" } }, { checked: true }]);
  });

  it("deletes a meal plan", async () => {
    rawFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(service().deleteMealPlan("10")).resolves.toBeUndefined();
    expect((rawFetch.mock.calls[0] as [string, RequestInit])[1].method).toBe("DELETE");
  });
});
