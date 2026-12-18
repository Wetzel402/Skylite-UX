import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockNuxtImport, mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { readBody, setResponseStatus } from "h3";
import { nextTick } from "vue";

import type { ShoppingListItem, ShoppingListWithOrder } from "~/types/database";
import type { DialogField } from "~/types/ui";

import ShoppingListItemDialog from "../../../../app/components/shopping/shoppingListItemDialog.vue";

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    error: vi.fn(),
  },
}));

const testDate = new Date("2026-01-26T12:00:00Z");

const {
  mockUseNuxtData,
  mockRefreshNuxtData,
  mockFetch,
  listsDataRef,
} = vi.hoisted(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ref } = require("vue");
    const dataRef = ref([]);
    const store = new Map();
    store.set("native-shopping-lists", dataRef);

    const useNuxtDataMock = vi.fn((key: string) => {
      if (!store.has(key)) {
        store.set(key, ref(null));
      }
      return { data: store.get(key)! };
    });

    const refreshNuxtDataMock = vi.fn(async (key: string) => {
      if (key === "native-shopping-lists" && store.has(key)) {
        store.get(key)!.value = dataRef.value;
      }
      return undefined;
    });

    const fetchMock = vi.fn();
    return {
      mockUseNuxtData: useNuxtDataMock,
      mockRefreshNuxtData: refreshNuxtDataMock,
      mockFetch: fetchMock,
      listsDataRef: dataRef,
    };
  },
);

mockNuxtImport("useNuxtData", () => mockUseNuxtData);
mockNuxtImport("refreshNuxtData", () => mockRefreshNuxtData);

import { useShoppingLists } from "../../../../app/composables/useShoppingLists";

describe("useShoppingLists", () => {
  const mockLists: ShoppingListWithOrder[] = [
    {
      id: "list-1",
      name: "Groceries",
      order: 1,
      createdAt: testDate,
      updatedAt: testDate,
      items: [],
      _count: { items: 0 },
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    listsDataRef.value = [...mockLists];
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("should return shopping lists from useNuxtData", () => {
    const { shoppingLists } = useShoppingLists();
    expect(shoppingLists.value).toEqual(mockLists);
  });

  it("should return empty array when lists data is null", () => {
    listsDataRef.value = null;
    const { shoppingLists } = useShoppingLists();
    expect(shoppingLists.value).toEqual([]);
  });

  it("should return multiple lists when data has many items", () => {
    const many = [
      ...mockLists,
      { ...mockLists[0]!, id: "list-2", name: "Second", order: 2 },
      { ...mockLists[0]!, id: "list-3", name: "Third", order: 3 },
    ];
    listsDataRef.value = many;
    const { shoppingLists } = useShoppingLists();
    expect(shoppingLists.value).toHaveLength(3);
  });

  it("should have loading state", () => {
    const { loading } = useShoppingLists();
    expect(loading.value).toBe(false);
  });

  it("should have error state", () => {
    const { error } = useShoppingLists();
    expect(error.value).toBeNull();
  });

  describe("getShoppingLists", () => {
    it("should call refreshNuxtData and return lists", async () => {
      const { getShoppingLists, loading } = useShoppingLists();

      await getShoppingLists();

      expect(mockRefreshNuxtData).toHaveBeenCalledWith("native-shopping-lists");
      expect(loading.value).toBe(false);
    });

    it("should set loading to true during fetch", async () => {
      mockRefreshNuxtData.mockImplementation(
        () => new Promise(resolve => setTimeout(resolve, 100)),
      );
      const { getShoppingLists, loading } = useShoppingLists();

      const fetchPromise = getShoppingLists();
      expect(loading.value).toBe(true);

      await fetchPromise;
      expect(loading.value).toBe(false);
    });

    it("should handle fetch errors", async () => {
      mockRefreshNuxtData.mockRejectedValueOnce(new Error("Fetch failed"));
      const { getShoppingLists, error } = useShoppingLists();

      await expect(getShoppingLists()).rejects.toThrow("Fetch failed");
      expect(error.value).toBe("Failed to fetch shopping lists");
    });
  });

  describe("reorderShoppingList", () => {
    const cleanups: (() => void)[] = [];
    let reorderBodies: unknown[] = [];

    const threeLists = () => [
      { ...mockLists[0]!, id: "list-a", name: "A", order: 0 },
      { ...mockLists[0]!, id: "list-b", name: "B", order: 1 },
      { ...mockLists[0]!, id: "list-c", name: "C", order: 2 },
    ];

    function reorderEndpoint(status = 200) {
      reorderBodies = [];
      cleanups.push(registerEndpoint("/api/shopping-lists/reorder", {
        method: "PUT",
        handler: async (event) => {
          reorderBodies.push(await readBody(event));
          if (status !== 200) {
            setResponseStatus(event, status);
            return { message: "nope" };
          }
          return { success: true };
        },
      }));
    }

    afterEach(() => {
      cleanups.splice(0).forEach(cleanup => cleanup());
    });

    it.each([
      ["list-b", "up", ["list-b", "list-a", "list-c"]],
      ["list-b", "down", ["list-a", "list-c", "list-b"]],
      ["list-c", "up", ["list-a", "list-c", "list-b"]],
      ["list-a", "down", ["list-b", "list-a", "list-c"]],
    ] as const)("moves %s %s by exactly one position", async (listId, direction, expected) => {
      listsDataRef.value = threeLists();
      mockRefreshNuxtData.mockResolvedValue(undefined);
      reorderEndpoint();
      const { reorderShoppingList, shoppingLists } = useShoppingLists();

      await reorderShoppingList(listId, direction);

      expect(reorderBodies).toEqual([{ listIds: expected }]);
      expect([...shoppingLists.value].sort((a, b) => a.order - b.order).map(list => list.id)).toEqual(expected);
    });

    it("does nothing when moving the first list up", async () => {
      listsDataRef.value = threeLists();
      reorderEndpoint();
      const { reorderShoppingList } = useShoppingLists();

      await reorderShoppingList("list-a", "up");

      expect(reorderBodies).toEqual([]);
    });

    it("rolls back the optimistic move when the request fails", async () => {
      const lists = threeLists();
      listsDataRef.value = lists;
      reorderEndpoint(500);
      const { reorderShoppingList, shoppingLists, error } = useShoppingLists();

      await expect(reorderShoppingList("list-b", "up")).rejects.toThrow();

      expect(
        [...shoppingLists.value].sort((a, b) => a.order - b.order).map(list => list.id),
      ).toEqual(["list-a", "list-b", "list-c"]);
      expect(shoppingLists.value.find(list => list.id === "list-a")?.order).toBe(0);
      expect(shoppingLists.value.find(list => list.id === "list-b")?.order).toBe(1);
      expect(shoppingLists.value.find(list => list.id === "list-c")?.order).toBe(2);
      expect(error.value).toBe("Failed to reorder shopping list");
    });

    it("swaps adjacent list ids when stored order values are tied", async () => {
      listsDataRef.value = [
        { ...mockLists[0]!, id: "list-a", name: "A", order: 0 },
        { ...mockLists[0]!, id: "list-b", name: "B", order: 0 },
        { ...mockLists[0]!, id: "list-c", name: "C", order: 1 },
      ];
      mockRefreshNuxtData.mockResolvedValue(undefined);
      reorderEndpoint();
      const { reorderShoppingList, shoppingLists } = useShoppingLists();

      await reorderShoppingList("list-b", "up");

      expect(reorderBodies).toEqual([{ listIds: ["list-b", "list-a", "list-c"] }]);
      expect([...shoppingLists.value].sort((a, b) => a.order - b.order).map(list => list.id)).toEqual([
        "list-b",
        "list-a",
        "list-c",
      ]);
    });

    it("preserves concurrent list updates when reorder rollback restores only order", async () => {
      listsDataRef.value = threeLists();
      const concurrentItem = {
        id: "item-new",
        name: "Milk",
        checked: false,
        order: 0,
        notes: null,
        quantity: 1,
        unit: null,
        label: null,
        food: null,
        shoppingListId: "list-a",
        createdAt: testDate,
        updatedAt: testDate,
      };
      cleanups.push(registerEndpoint("/api/shopping-lists/reorder", {
        method: "PUT",
        handler: async (event) => {
          reorderBodies.push(await readBody(event));
          listsDataRef.value = listsDataRef.value.map((list: ShoppingListWithOrder) =>
            list.id === "list-a"
              ? { ...list, items: [concurrentItem], _count: { items: 1 } }
              : list,
          );
          setResponseStatus(event, 500);
          return { message: "nope" };
        },
      }));
      const { reorderShoppingList, shoppingLists, error } = useShoppingLists();

      await expect(reorderShoppingList("list-b", "up")).rejects.toThrow();

      expect(shoppingLists.value.find(list => list.id === "list-a")?.order).toBe(0);
      expect(shoppingLists.value.find(list => list.id === "list-b")?.order).toBe(1);
      expect(shoppingLists.value.find(list => list.id === "list-a")?.items).toEqual([concurrentItem]);
      expect(error.value).toBe("Failed to reorder shopping list");
    });

    it("ignores stale reorder failure rollback after a newer reorder succeeds", async () => {
      listsDataRef.value = threeLists();
      mockRefreshNuxtData.mockResolvedValue(undefined);
      reorderBodies = [];
      let releaseFirst: (() => void) | undefined;
      const firstHeld = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let callCount = 0;
      cleanups.push(registerEndpoint("/api/shopping-lists/reorder", {
        method: "PUT",
        handler: async (event) => {
          reorderBodies.push(await readBody(event));
          callCount += 1;
          if (callCount === 1) {
            await firstHeld;
            setResponseStatus(event, 500);
            return { message: "nope" };
          }
          return { success: true };
        },
      }));
      const { reorderShoppingList, shoppingLists } = useShoppingLists();

      const staleReorder = reorderShoppingList("list-c", "up");
      await vi.waitFor(() => expect(reorderBodies).toHaveLength(1));

      await reorderShoppingList("list-c", "up");
      releaseFirst?.();
      await expect(staleReorder).rejects.toThrow();

      expect(
        [...shoppingLists.value].sort((a, b) => a.order - b.order).map(list => list.id),
      ).toEqual(["list-c", "list-a", "list-b"]);
    });
  });

  describe("deleteShoppingList", () => {
    it("should delete and refresh when fetch ok", async () => {
      mockFetch.mockResolvedValue({ ok: true });
      const { deleteShoppingList } = useShoppingLists();

      await deleteShoppingList("list-1");

      expect(mockFetch).toHaveBeenCalledWith("/api/shopping-lists/list-1", {
        method: "DELETE",
      });
      expect(mockRefreshNuxtData).toHaveBeenCalledWith("native-shopping-lists");
    });

    it("should set error when fetch not ok", async () => {
      mockFetch.mockResolvedValue({ ok: false });
      const { deleteShoppingList, error } = useShoppingLists();

      await expect(deleteShoppingList("list-1")).rejects.toThrow(
        "Failed to delete shopping list",
      );
      expect(error.value).toBe("Failed to delete shopping list");
    });
  });

  describe("reorderItem", () => {
    const cleanups: (() => void)[] = [];
    let reorderBodies: unknown[] = [];

    function reorderItem(id: string, order: number, checked: boolean) {
      return { id, name: id, order, checked, notes: null, quantity: 1, unit: null, label: null, food: null, shoppingListId: "list-1" };
    }

    function listWith(items: ReturnType<typeof reorderItem>[]) {
      return { id: "list-1", name: "Groceries", order: 0, createdAt: new Date(), updatedAt: new Date(), items, _count: { items: items.length } };
    }

    beforeEach(() => {
      reorderBodies = [];
      cleanups.push(registerEndpoint("/api/shopping-list-items/reorder", {
        method: "PUT",
        handler: async (event) => {
          reorderBodies.push(await readBody(event));
          return { success: true };
        },
      }));
    });

    afterEach(() => {
      cleanups.splice(0).forEach(cleanup => cleanup());
    });

    it("swaps with the previous item in the same section, skipping checked items", async () => {
      listsDataRef.value = [listWith([reorderItem("milk", 0, false), reorderItem("bread", 1, true), reorderItem("cheese", 2, false)])];
      const { reorderItem: reorder } = useShoppingLists();

      await reorder("cheese", "up");

      expect(reorderBodies).toEqual([{ itemIds: ["cheese", "bread", "milk"] }]);
    });

    it("swaps completed items only with other completed items", async () => {
      listsDataRef.value = [listWith([reorderItem("eggs", 0, true), reorderItem("milk", 1, false), reorderItem("bread", 2, true)])];
      const { reorderItem: reorder } = useShoppingLists();

      await reorder("eggs", "down");

      expect(reorderBodies).toEqual([{ itemIds: ["bread", "milk", "eggs"] }]);
    });

    it("does nothing when the item is first in its section", async () => {
      listsDataRef.value = [listWith([reorderItem("bread", 0, true), reorderItem("milk", 1, false)])];
      const { reorderItem: reorder } = useShoppingLists();

      await reorder("milk", "up");

      expect(reorderBodies).toEqual([]);
    });
  });
});

const mealieNonFoodFields: DialogField[] = [
  { key: "quantity", label: "Quantity", type: "number", min: 0, canEdit: true },
  { key: "notes", label: "Notes", type: "textarea", canEdit: true },
];

const nativeFields: DialogField[] = [
  { key: "name", label: "Item Name", type: "text", required: true, canEdit: true },
  { key: "quantity", label: "Quantity", type: "number", min: 0, canEdit: true },
  { key: "notes", label: "Notes", type: "textarea", canEdit: true },
];

function dialogItem(overrides: Partial<ShoppingListItem> = {}): ShoppingListItem {
  return {
    id: "item-1",
    name: "Dog food",
    checked: false,
    order: 0,
    notes: "the blue bag",
    quantity: 1,
    unit: null,
    label: null,
    food: null,
    ...overrides,
  };
}

async function saveWith(props: { item: ShoppingListItem; fields: DialogField[] }, edit: (wrapper: Awaited<ReturnType<typeof mountSuspended>>) => Promise<void>) {
  const wrapper = await mountSuspended(ShoppingListItemDialog, {
    props: { isOpen: true, ...props },
  });
  await edit(wrapper);
  const save = wrapper.findAll("button").find(button => /Update Item|Add Item/.test(button.text()));
  expect(save).toBeTruthy();
  await save!.trigger("click");
  const emitted = wrapper.emitted("save");
  expect(emitted).toBeTruthy();
  return emitted![0]![0] as { name: string; notes: string; quantity: number };
}

describe("ShoppingListItemDialog", () => {
  const mounted: Awaited<ReturnType<typeof mountSuspended>>[] = [];

  afterEach(() => {
    mounted.splice(0).forEach(wrapper => wrapper.unmount());
  });

  it("keeps the item name when an integration without a name field edits an item with a separate note", async () => {
    const saved = await saveWith(
      { item: dialogItem(), fields: mealieNonFoodFields },
      async (wrapper) => {
        await wrapper.find("input[type=\"number\"]").setValue(2);
      },
    );
    expect(saved).toMatchObject({ name: "Dog food", notes: "the blue bag", quantity: 2 });
  });

  it("keeps the item name when notes are empty and there is no name field", async () => {
    const saved = await saveWith(
      { item: dialogItem({ notes: null }), fields: mealieNonFoodFields },
      async (wrapper) => {
        await wrapper.find("input[type=\"number\"]").setValue(3);
      },
    );
    expect(saved).toMatchObject({ name: "Dog food", notes: "", quantity: 3 });
  });

  it("uses the notes field as the item text when the item has no separate note", async () => {
    const saved = await saveWith(
      { item: dialogItem({ notes: "Dog food" }), fields: mealieNonFoodFields },
      async (wrapper) => {
        await wrapper.find("textarea").setValue("Dog food (large)");
      },
    );
    expect(saved).toMatchObject({ name: "Dog food (large)", notes: "Dog food (large)" });
  });

  it("uses the name field when the dialog shows one", async () => {
    const saved = await saveWith(
      { item: dialogItem(), fields: nativeFields },
      async (wrapper) => {
        await wrapper.find("input[type=\"text\"]").setValue("Cat food");
      },
    );
    expect(saved).toMatchObject({ name: "Cat food", notes: "the blue bag" });
  });

  it("closes on Escape", async () => {
    const wrapper = await mountSuspended(ShoppingListItemDialog, {
      props: { isOpen: true, item: null, fields: [] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await nextTick();
    await nextTick();
    await wrapper.find(".fixed.inset-0").trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toBeTruthy();
  });

  it("moves focus into the dialog when it opens", async () => {
    const wrapper = await mountSuspended(ShoppingListItemDialog, {
      props: { isOpen: true, item: null, fields: [] },
      attachTo: document.body,
    });
    mounted.push(wrapper);
    await nextTick();
    await nextTick();
    const panel = wrapper.find("[tabindex=\"-1\"]").element as HTMLElement;
    expect(panel.contains(document.activeElement)).toBe(true);
  });
});
