import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MealPlanEntry } from "~/types/integrations";
import type { MealieMealPlanEntry, MealieRecipeReference, MealieShoppingListItem } from "~~/server/integrations/mealie/types";

const {
  getShoppingListItem,
  updateShoppingListItemById,
  createMealPlan,
  updateMealPlan,
} = vi.hoisted(() => ({
  getShoppingListItem: vi.fn(),
  updateShoppingListItemById: vi.fn(),
  createMealPlan: vi.fn(),
  updateMealPlan: vi.fn(),
}));

vi.mock("consola", () => ({
  consola: {
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock("~~/server/integrations/mealie", () => ({
  formatMealieDuration: vi.fn(),
  MealieService: class {
    getShoppingListItem = getShoppingListItem;
    updateShoppingListItemById = updateShoppingListItemById;
    createMealPlan = createMealPlan;
    updateMealPlan = updateMealPlan;
  },
}));

vi.mock("../../../../../server/integrations/mealie", () => ({
  formatMealieDuration: vi.fn(),
  MealieService: class {
    getShoppingListItem = getShoppingListItem;
    updateShoppingListItemById = updateShoppingListItemById;
    createMealPlan = createMealPlan;
    updateMealPlan = updateMealPlan;
  },
}));

import { createMealieService, isMealieFoodItem } from "~/integrations/mealie/mealie";

function mealieItem(overrides: Partial<MealieShoppingListItem> = {}): MealieShoppingListItem {
  return {
    id: "item-a",
    quantity: 1,
    unit: null,
    food: null,
    note: "Milk",
    isFood: false,
    disableAmount: true,
    display: "Milk",
    shoppingListId: "list-1",
    checked: false,
    position: 0,
    foodId: null,
    labelId: null,
    unitId: null,
    extras: {},
    groupId: "group-1",
    householdId: "house-1",
    label: null,
    recipeReferences: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function mealieRecipe(overrides: Partial<MealieRecipeReference> = {}): MealieRecipeReference {
  return {
    id: "recipe-1",
    name: "Pasta",
    slug: "pasta",
    description: "A pasta recipe",
    image: null,
    recipeYield: null,
    totalTime: null,
    prepTime: null,
    cookTime: null,
    performTime: null,
    rating: null,
    orgURL: null,
    dateAdded: "2026-01-01T00:00:00Z",
    dateUpdated: "2026-01-01T00:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function mealiePlan(overrides: Partial<MealieMealPlanEntry> = {}): MealieMealPlanEntry {
  return {
    id: 7,
    date: "2026-01-02",
    entryType: "dinner",
    title: "",
    text: "No onions",
    recipeId: "recipe-1",
    groupId: "group-1",
    userId: "user-1",
    recipe: mealieRecipe(),
    ...overrides,
  };
}

describe("Mealie shopping item mutations", () => {
  beforeEach(() => {
    getShoppingListItem.mockReset();
    updateShoppingListItemById.mockReset();
  });

  it("retargets a queued toggle to the surviving item after a merge", async () => {
    const itemA = mealieItem({ id: "item-a", note: "Milk" });
    const itemB = mealieItem({ id: "item-b", note: "Milk", quantity: 2 });
    const itemBChecked = mealieItem({ id: "item-b", note: "Milk", quantity: 2, checked: true });

    let resolveMerge: ((value: unknown) => void) | undefined;
    getShoppingListItem
      .mockResolvedValueOnce(itemA)
      .mockResolvedValueOnce(itemB)
      .mockResolvedValueOnce(itemBChecked);
    updateShoppingListItemById
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveMerge = resolve;
      }))
      .mockResolvedValueOnce({
        createdItems: [],
        updatedItems: [itemBChecked],
        deletedItems: [],
      });

    const service = createMealieService("int-1", "key", "http://mealie", ["shopping"]);
    const mergePending = service.updateShoppingListItem("item-a", { quantity: 2 });
    const togglePending = service.toggleItem("item-a", true);

    await vi.waitFor(() => expect(updateShoppingListItemById).toHaveBeenCalledTimes(1));

    resolveMerge?.({
      createdItems: [],
      updatedItems: [itemB],
      deletedItems: [itemA],
    });
    await mergePending;

    const toggled = await togglePending;
    expect(toggled.id).toBe("item-b");
    expect(toggled.checked).toBe(true);
    expect(getShoppingListItem.mock.calls.map(call => call[0])).toEqual([
      "item-a",
      "item-b",
      "item-b",
    ]);
    expect(updateShoppingListItemById.mock.calls.map(call => call[0])).toEqual([
      "item-a",
      "item-b",
    ]);
  });

  it("serializes a redirected toggle behind mutations already queued for the survivor", async () => {
    const itemA = mealieItem({ id: "item-a", note: "Milk" });
    const itemB = mealieItem({ id: "item-b", note: "Milk", quantity: 2 });
    const itemBNamed = mealieItem({ id: "item-b", note: "Whole milk", quantity: 2 });
    const itemBChecked = mealieItem({ id: "item-b", note: "Whole milk", quantity: 2, checked: true });

    let resolveB: ((value: unknown) => void) | undefined;
    let resolveMerge: ((value: unknown) => void) | undefined;
    const callOrder: string[] = [];

    getShoppingListItem.mockImplementation(async (id: string) => {
      if (id === "item-a")
        return itemA;
      if (id === "item-b") {
        if (callOrder.includes("b-update"))
          return itemBNamed;
        return itemB;
      }
      throw new Error(`unexpected id ${id}`);
    });

    updateShoppingListItemById.mockImplementation((id: string, payload: { note?: string; checked?: boolean; quantity?: number }) => {
      if (id === "item-b" && payload.checked === true) {
        callOrder.push("a-toggle-on-b");
        return Promise.resolve({
          createdItems: [],
          updatedItems: [itemBChecked],
          deletedItems: [],
        });
      }
      if (id === "item-b" && payload.note === "Whole milk") {
        callOrder.push("b-update-start");
        return new Promise((resolve) => {
          resolveB = (value) => {
            callOrder.push("b-update");
            resolve(value);
          };
        });
      }
      if (id === "item-a") {
        callOrder.push("a-merge-start");
        return new Promise((resolve) => {
          resolveMerge = (value) => {
            callOrder.push("a-merge");
            resolve(value);
          };
        });
      }
      throw new Error(`unexpected update ${id}`);
    });

    const service = createMealieService("int-1", "key", "http://mealie", ["shopping"]);
    const bPending = service.updateShoppingListItem("item-b", { name: "Whole milk" });
    await vi.waitFor(() => expect(callOrder).toContain("b-update-start"));

    const mergePending = service.updateShoppingListItem("item-a", { quantity: 2 });
    await vi.waitFor(() => expect(callOrder).toContain("a-merge-start"));

    const togglePending = service.toggleItem("item-a", true);

    resolveMerge?.({
      createdItems: [],
      updatedItems: [itemB],
      deletedItems: [itemA],
    });
    await mergePending;

    expect(callOrder).not.toContain("a-toggle-on-b");

    resolveB?.({
      createdItems: [],
      updatedItems: [itemBNamed],
      deletedItems: [],
    });
    await bPending;

    const toggled = await togglePending;
    expect(toggled.id).toBe("item-b");
    expect(toggled.checked).toBe(true);
    expect(callOrder).toEqual([
      "b-update-start",
      "a-merge-start",
      "a-merge",
      "b-update",
      "a-toggle-on-b",
    ]);
  });

  it("keeps using the same item id when an update does not merge", async () => {
    const itemA = mealieItem({ id: "item-a", note: "Milk" });
    const itemAChecked = mealieItem({ id: "item-a", note: "Milk", checked: true });

    getShoppingListItem
      .mockResolvedValueOnce(itemA)
      .mockResolvedValueOnce(itemAChecked);
    updateShoppingListItemById
      .mockResolvedValueOnce({
        createdItems: [],
        updatedItems: [itemA],
        deletedItems: [],
      })
      .mockResolvedValueOnce({
        createdItems: [],
        updatedItems: [itemAChecked],
        deletedItems: [],
      });

    const service = createMealieService("int-1", "key", "http://mealie", ["shopping"]);
    await service.updateShoppingListItem("item-a", { quantity: 1 });
    const toggled = await service.toggleItem("item-a", true);

    expect(toggled.id).toBe("item-a");
    expect(getShoppingListItem.mock.calls.map(call => call[0])).toEqual(["item-a", "item-a"]);
    expect(updateShoppingListItemById.mock.calls.map(call => call[0])).toEqual(["item-a", "item-a"]);
  });
});

describe("Mealie v3 food items (isFood: null)", () => {
  beforeEach(() => {
    getShoppingListItem.mockReset();
    updateShoppingListItemById.mockReset();
  });

  it("treats an item linked to a food as a food item when isFood is null", () => {
    expect(isMealieFoodItem(mealieItem({ isFood: null as unknown as boolean, foodId: "food-1" }))).toBe(true);
    expect(isMealieFoodItem(mealieItem({ isFood: null as unknown as boolean }))).toBe(false);
    expect(isMealieFoodItem(mealieItem({ isFood: false, foodId: "food-1" }))).toBe(false);
    expect(isMealieFoodItem(null)).toBe(false);
  });

  it("keeps the food and writes the edited note instead of the item name", async () => {
    const food = {
      id: "food-1",
      name: "milk",
      pluralName: null,
      description: "",
      extras: {},
      labelId: null,
      aliases: [],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    } as unknown as MealieShoppingListItem["food"];
    const original = mealieItem({
      note: "",
      isFood: null as unknown as boolean,
      disableAmount: null as unknown as boolean,
      foodId: "food-1",
      food,
      quantity: 1,
    });
    getShoppingListItem.mockResolvedValueOnce(original);
    updateShoppingListItemById.mockResolvedValueOnce({
      createdItems: [],
      updatedItems: [{ ...original, quantity: 2 }],
      deletedItems: [],
    });

    const service = createMealieService("int-1", "key", "http://mealie", ["shopping"]);
    await service.updateShoppingListItem("item-a", { name: "Unknown", notes: "", quantity: 2 });

    const payload = updateShoppingListItemById.mock.calls[0]![1];
    expect(payload).toMatchObject({ quantity: 2, note: "", foodId: "food-1" });
    expect(payload.note).not.toBe("Unknown");
  });

  it("keeps foodId when quantity save sends empty food for a foodId-only item", async () => {
    const original = mealieItem({
      note: "",
      isFood: true,
      foodId: "food-1",
      food: null,
      quantity: 1,
    });
    getShoppingListItem.mockResolvedValueOnce(original);
    updateShoppingListItemById.mockResolvedValueOnce({
      createdItems: [],
      updatedItems: [{ ...original, quantity: 2 }],
      deletedItems: [],
    });

    const service = createMealieService("int-1", "key", "http://mealie", ["shopping"]);
    await service.updateShoppingListItem("item-a", { quantity: 2, food: "" });

    const payload = updateShoppingListItemById.mock.calls[0]![1];
    expect(payload.foodId).toBe("food-1");
    expect(payload.quantity).toBe(2);
  });
});

describe("Mealie meal plan notes", () => {
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    createMealPlan.mockReset();
    updateMealPlan.mockReset();
  });

  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup());
  });

  it("maps recipe-backed meal plans with a distinct note", async () => {
    cleanups.push(registerEndpoint("/api/integrations/mealie/api/households/mealplans", () => ({
      items: [mealiePlan()],
      total: 1,
    })));

    const service = createMealieService("int-1", "key", "http://mealie", ["meal"]);
    const entries = await service.getMealPlans("2026-01-01", "2026-01-31");

    expect(entries).toEqual([
      expect.objectContaining({
        id: "7",
        title: "Pasta",
        text: "No onions",
        recipe: expect.objectContaining({ id: "recipe-1", name: "Pasta" }),
      }),
    ]);
  });

  it("creates a recipe-backed meal and returns its note", async () => {
    const input = {
      date: "2026-01-02",
      entryType: "dinner" as const,
      title: "",
      text: "No onions",
      recipeId: "recipe-1",
    };
    createMealPlan.mockResolvedValueOnce(mealiePlan());

    const service = createMealieService("int-1", "key", "http://mealie", ["meal"]);
    const created = await service.createMealPlan(input);

    expect(createMealPlan).toHaveBeenCalledWith(input);
    expect(created.text).toBe("No onions");
    expect(created.recipe?.id).toBe("recipe-1");
  });

  it("updates a recipe-backed meal without dropping its note", async () => {
    const input = {
      date: "2026-01-02",
      entryType: "dinner" as const,
      title: "",
      text: "No onions",
      recipeId: "recipe-1",
    };
    updateMealPlan.mockResolvedValueOnce(mealiePlan());

    const entry: MealPlanEntry = {
      id: "7",
      integrationId: "int-1",
      date: "2026-01-02",
      entryType: "dinner",
      title: "Pasta",
      text: "Warm",
      recipe: { id: "recipe-1", slug: "pasta", name: "Pasta", description: null, imageUrl: null, totalTime: null },
      integrationData: { groupId: "group-1", userId: "user-1" },
    };

    const service = createMealieService("int-1", "key", "http://mealie", ["meal"]);
    const updated = await service.updateMealPlan(entry, input);

    expect(updateMealPlan).toHaveBeenCalledWith(7, {
      ...input,
      groupId: "group-1",
      userId: "user-1",
    });
    expect(updated.text).toBe("No onions");
    expect(updated.recipe?.id).toBe("recipe-1");
  });
});
