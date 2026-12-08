import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MealieShoppingListItem } from "~~/server/integrations/mealie/types";

const {
  getShoppingListItem,
  updateShoppingListItemById,
} = vi.hoisted(() => ({
  getShoppingListItem: vi.fn(),
  updateShoppingListItemById: vi.fn(),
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
  },
}));

vi.mock("../../../../../server/integrations/mealie", () => ({
  formatMealieDuration: vi.fn(),
  MealieService: class {
    getShoppingListItem = getShoppingListItem;
    updateShoppingListItemById = updateShoppingListItemById;
  },
}));

import { createMealieService } from "~/integrations/mealie/mealie";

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
