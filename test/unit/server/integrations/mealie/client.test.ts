import { describe, it, expect, beforeEach, vi } from "vitest";

import { formatMealieDuration, MealieService } from "../../../../../server/integrations/mealie/client";

describe("formatMealieDuration", () => {
  it("formats seconds as days, hours and minutes", () => {
    expect(formatMealieDuration(1800, null)).toBe("30 minutes");
    expect(formatMealieDuration(420, null)).toBe("7 minutes");
    expect(formatMealieDuration(6000, null)).toBe("1 hour 40 minutes");
    expect(formatMealieDuration(93_600, null)).toBe("1 day 2 hours");
  });

  it("prefers seconds over text", () => {
    expect(formatMealieDuration(1380, "about half an hour")).toBe("23 minutes");
  });

  it("falls back to free text when seconds are missing", () => {
    expect(formatMealieDuration(null, "20-30 minutes")).toBe("20-30 minutes");
    expect(formatMealieDuration(undefined, "  1 hr 40 min ")).toBe("1 hr 40 min");
    expect(formatMealieDuration(0, "Prep overnight")).toBe("Prep overnight");
  });

  it("formats ISO 8601 durations", () => {
    expect(formatMealieDuration(null, "PT1H30M")).toBe("1 hour 30 minutes");
    expect(formatMealieDuration(null, "PT90M")).toBe("1 hour 30 minutes");
    expect(formatMealieDuration(null, "P1DT2H")).toBe("1 day 2 hours");
    expect(formatMealieDuration(null, "P31D")).toBe("31 days");
  });

  it("hides negative, malformed or empty durations", () => {
    expect(formatMealieDuration(null, "PT-478649H30M40S")).toBeNull();
    expect(formatMealieDuration(null, "PT0S")).toBeNull();
    expect(formatMealieDuration(-60, null)).toBeNull();
    expect(formatMealieDuration(null, "   ")).toBeNull();
    expect(formatMealieDuration(null, null)).toBeNull();
    expect(formatMealieDuration(20, null)).toBeNull();
  });
});

describe("MealieService", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ items: [], total: 0 }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  it("should call fetch with URL including /api/integrations/mealie/ and integrationId for getShoppingLists", async () => {
    const service = new MealieService("int-123");
    await service.getShoppingLists();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("/api/integrations/mealie/");
    expect(url).toContain("integrationId=int-123");
    expect(url).toContain("perPage=-1");
  });

  it("should call fetch with correct path for getShoppingList", async () => {
    const service = new MealieService("int-456");
    await service.getShoppingList("list-1");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("api/households/shopping/lists/list-1");
    expect(url).toContain("integrationId=int-456");
  });

  it("should throw when response is not ok", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, statusText: "Not Found" });

    const service = new MealieService("int-1");
    await expect(service.getShoppingLists()).rejects.toThrow("Mealie API error: Not Found");
  });

  it("should call fetch with POST and body for createShoppingListItem", async () => {
    const item = { note: "Bread" };
    const service = new MealieService("int-1");
    await service.createShoppingListItem(item);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(options?.method).toBe("POST");
    expect(options?.body).toBe(JSON.stringify(item));
  });

  it("should call fetch with DELETE and ids query for deleteShoppingListItems", async () => {
    const service = new MealieService("int-1");
    await service.deleteShoppingListItems(["id-1", "id-2"]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api/households/shopping/items");
    expect(url).toContain("ids=id-1");
    expect(url).toContain("ids=id-2");
    expect(options?.method).toBe("DELETE");
  });

  it("should call fetch with PUT and path for updateShoppingListItemById", async () => {
    const collection = {
      createdItems: [],
      updatedItems: [{ id: "item-1", checked: true }],
      deletedItems: [],
    };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => collection,
    });
    const service = new MealieService("int-1");
    const result = await service.updateShoppingListItemById("item-1", { checked: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api/households/shopping/items/item-1");
    expect(options?.method).toBe("PUT");
    expect(options?.body).toBe(JSON.stringify({ checked: true }));
    expect(result).toEqual(collection);
    expect(result.updatedItems[0]?.id).toBe("item-1");
  });

  it("should search foods and units by name", async () => {
    const foods = { page: 1, per_page: 20, total: 1, total_pages: 1, items: [{ id: "food-1", name: "Flour" }], next: null, previous: null };
    const units = { page: 1, per_page: 20, total: 1, total_pages: 1, items: [{ id: "unit-1", name: "Gram", abbreviation: "g" }], next: null, previous: null };
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => foods })
      .mockResolvedValueOnce({ ok: true, json: async () => units });
    const service = new MealieService("int-1");

    await expect(service.searchFoods("Flour")).resolves.toEqual(foods);
    await expect(service.searchUnits("g")).resolves.toEqual(units);

    expect(fetchMock.mock.calls[0]?.[0]).toContain("api/foods?");
    expect(fetchMock.mock.calls[0]?.[0]).toContain("search=Flour");
    expect(fetchMock.mock.calls[1]?.[0]).toContain("api/units?");
    expect(fetchMock.mock.calls[1]?.[0]).toContain("search=g");
  });

  it("should POST new meal plan entries", async () => {
    const input = { date: "2026-01-02", entryType: "dinner" as const, title: "", text: "No onions", recipeId: "recipe-1" };
    const service = new MealieService("int-1");
    await service.createMealPlan(input);

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api/households/mealplans");
    expect(options?.method).toBe("POST");
    expect(options?.body).toBe(JSON.stringify(input));
    expect(JSON.parse(options?.body as string)).toMatchObject({ text: "No onions", recipeId: "recipe-1" });
  });

  it("should PUT meal plan updates with id and ownership", async () => {
    const service = new MealieService("int-1");
    await service.updateMealPlan(7, {
      date: "2026-01-02",
      entryType: "lunch",
      title: "Soup",
      text: "No onions",
      recipeId: "recipe-1",
      groupId: "group-1",
      userId: "user-1",
    });

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api/households/mealplans/7");
    expect(options?.method).toBe("PUT");
    expect(JSON.parse(options?.body as string)).toMatchObject({
      id: 7,
      groupId: "group-1",
      userId: "user-1",
      title: "Soup",
      text: "No onions",
      recipeId: "recipe-1",
    });
  });

  it("should DELETE meal plan entries", async () => {
    const service = new MealieService("int-1");
    await service.deleteMealPlan(7);

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api/households/mealplans/7");
    expect(options?.method).toBe("DELETE");
    expect(options).not.toHaveProperty("noContent");
  });

  it("should treat a successful empty meal plan DELETE as success without JSON parsing", async () => {
    const json = vi.fn(() => Promise.reject(new Error("Unexpected end of JSON input")));
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 204,
      json,
    });

    const service = new MealieService("int-1");
    await expect(service.deleteMealPlan(7)).resolves.toBeUndefined();
    expect(json).not.toHaveBeenCalled();
  });

  it("should search recipes with an encoded query", async () => {
    const service = new MealieService("int-1");
    await service.searchRecipes("mac & cheese");

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("api/recipes");
    expect(url).toContain("search=mac+%26+cheese");
  });

  it("should request one random recipe with a pagination seed", async () => {
    const service = new MealieService("int-1");
    await service.getRandomRecipe();

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("api/recipes");
    expect(url).toContain("orderBy=random");
    expect(url).toContain("perPage=1");
    expect(url).toMatch(/paginationSeed=[^&]+/);
  });

  it("should fetch a recipe by slug", async () => {
    const service = new MealieService("int-1");
    await service.getRecipe("pasta-bake");

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("api/recipes/pasta-bake");
  });

  it("should POST recipe ingredients to a shopping list", async () => {
    const service = new MealieService("int-1");
    await service.addRecipeToShoppingList("list-1", "recipe-1");

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("api/households/shopping/lists/list-1/recipe");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual([{ recipeId: "recipe-1", recipeIncrementQuantity: 1 }]);
  });

  it("should POST only the selected recipe ingredients when provided", async () => {
    const service = new MealieService("int-1");
    const recipeIngredients = [{ referenceId: "ing-1", note: "flour" }];
    await service.addRecipeToShoppingList("list-1", "recipe-1", recipeIngredients);

    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(options?.body as string)).toEqual([{ recipeId: "recipe-1", recipeIncrementQuantity: 1, recipeIngredients }]);
  });
});
