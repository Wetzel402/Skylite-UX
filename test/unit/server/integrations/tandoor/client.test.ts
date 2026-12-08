import { describe, it, expect, beforeEach, vi } from "vitest";

import { TandoorService } from "../../../../../server/integrations/tandoor/client";

vi.mock("consola", () => ({
  consola: { error: vi.fn() },
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("TandoorService", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);
  });

  function lastCall() {
    return fetchMock.mock.calls.at(-1) as [string, RequestInit];
  }

  it("should call fetch with URL containing /api/integrations/tandoor and integrationId", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ results: [] }));
    const service = new TandoorService("int-456");
    await service.getMealTypes();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = lastCall();
    expect(url).toContain("/api/integrations/tandoor");
    expect(url).toContain("integrationId=int-456");
    expect(url).toContain("/meal-type/");
  });

  it("should throw when response is not ok", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Error", { status: 500, statusText: "Server Error" }));

    const service = new TandoorService("int-1");
    await expect(service.getMealTypes()).rejects.toThrow(
      "Tandoor API error: 500 Server Error",
    );
  });

  it("should join integrationId with & when the path already has a query", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ results: [{ id: 7, name: "Soup" }] }));
    const service = new TandoorService("int-1");
    const result = await service.searchRecipes("apple");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = lastCall();
    expect(url).toBe("/api/integrations/tandoor/recipe/?query=apple&page_size=20&integrationId=int-1");
    expect(result).toEqual([{ id: 7, name: "Soup" }]);
  });

  it("gets and creates meal types", async () => {
    const service = new TandoorService("int-1");
    fetchMock.mockResolvedValueOnce(jsonResponse({
      results: [{ id: 3, name: "Dinner", order: 2 }],
      next: null,
    }));
    await expect(service.getMealTypes()).resolves.toEqual([{ id: 3, name: "Dinner", order: 2 }]);
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/meal-type/?page_size=100&page=1&integrationId=int-1");

    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        results: [{ id: 3, name: "Dinner", order: 2 }],
        next: "https://tandoor.example.com/api/meal-type/?page=2",
      }))
      .mockResolvedValueOnce(jsonResponse({
        results: [{ id: 9, name: "Brunch", order: 5, time: "10:30:00" }],
        next: null,
      }));
    await expect(service.getMealTypes()).resolves.toEqual([
      { id: 3, name: "Dinner", order: 2 },
      { id: 9, name: "Brunch", order: 5, time: "10:30:00" },
    ]);
    expect(fetchMock.mock.calls.at(-2)?.[0]).toBe("/api/integrations/tandoor/meal-type/?page_size=100&page=1&integrationId=int-1");
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/meal-type/?page_size=100&page=2&integrationId=int-1");

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 9, name: "Brunch", order: 5, time: "10:30:00" }));
    await expect(service.getMealType(9)).resolves.toMatchObject({ id: 9, name: "Brunch" });
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/meal-type/9/?integrationId=int-1");

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 4, name: "Lunch", order: 1, time: "12:00:00" }));
    await service.createMealType({ name: "Lunch", order: 1, time: "12:00" });
    expect(lastCall()[1]).toMatchObject({ method: "POST", body: JSON.stringify({ name: "Lunch", order: 1, time: "12:00" }) });
  });

  it("creates, updates and deletes meal plans", async () => {
    const service = new TandoorService("int-1");
    const input = {
      title: "",
      recipe: { id: 7, name: "Soup" },
      servings: 4,
      note: "",
      from_date: "2026-11-05",
      to_date: "2026-11-05",
      meal_type: { id: 3, name: "Dinner" },
    };

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 10 }));
    await service.createMealPlan(input);
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/meal-plan/?integrationId=int-1");
    expect(lastCall()[1]).toMatchObject({ method: "POST", body: JSON.stringify(input) });

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 10 }));
    await service.updateMealPlan(10, { note: "Leftovers" });
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/meal-plan/10/?integrationId=int-1");
    expect(lastCall()[1]).toMatchObject({ method: "PATCH", body: JSON.stringify({ note: "Leftovers" }) });

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(service.deleteMealPlan(10)).resolves.toBeUndefined();
    expect(lastCall()[1]).toMatchObject({ method: "DELETE" });
  });

  it("searches recipes, picks a random recipe and loads a recipe", async () => {
    const service = new TandoorService("int-1");

    fetchMock.mockResolvedValueOnce(jsonResponse({ results: [{ id: 7, name: "Soup" }] }));
    await expect(service.searchRecipes("soup pot")).resolves.toEqual([{ id: 7, name: "Soup" }]);
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/recipe/?query=soup+pot&page_size=20&integrationId=int-1");

    fetchMock.mockResolvedValueOnce(jsonResponse({ results: [{ id: 8, name: "Stew" }] }));
    await expect(service.getRandomRecipe()).resolves.toEqual({ id: 8, name: "Stew" });
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/recipe/?random=true&page_size=1&integrationId=int-1");

    fetchMock.mockResolvedValueOnce(jsonResponse({ results: [] }));
    await expect(service.getRandomRecipe()).resolves.toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 7, name: "Soup", steps: [] }));
    await service.getRecipe(7);
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/recipe/7/?integrationId=int-1");
  });

  it("adds a recipe to the shopping list with selected ingredients", async () => {
    const service = new TandoorService("int-1");

    fetchMock.mockResolvedValueOnce(jsonResponse({ msg: "added" }));
    await service.addRecipeToShopping(7, [1, 2]);
    expect(lastCall()[0]).toBe("/api/integrations/tandoor/recipe/7/shopping/?integrationId=int-1");
    expect(lastCall()[1]).toMatchObject({ method: "PUT", body: JSON.stringify({ ingredients: [1, 2] }) });

    fetchMock.mockResolvedValueOnce(jsonResponse({ msg: "added" }));
    await service.addRecipeToShopping(7);
    expect(lastCall()[1]).toMatchObject({ body: JSON.stringify({}) });
  });
});
