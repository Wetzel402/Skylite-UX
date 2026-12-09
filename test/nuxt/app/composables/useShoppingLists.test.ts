import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";

import type { ShoppingListWithOrder } from "~/types/database";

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
  mockDollarFetch,
  mockIsDemoMode,
  mockEnsureDemoStore,
  mockSetNuxtData,
  listsDataRef,
  demoStoreRef,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue") as typeof import("vue");
  const dataRef = ref<ShoppingListWithOrder[] | null>([]);
  const storeRef = ref({ shoppingLists: [] as ShoppingListWithOrder[] });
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

  const setNuxtDataMock = vi.fn((key: string, value: ShoppingListWithOrder[] | null) => {
    if (key === "native-shopping-lists") {
      dataRef.value = value;
    }
  });

  const fetchMock = vi.fn();
  const dollarFetchMock = vi.fn();
  return {
    mockUseNuxtData: useNuxtDataMock,
    mockRefreshNuxtData: refreshNuxtDataMock,
    mockFetch: fetchMock,
    mockDollarFetch: dollarFetchMock,
    mockIsDemoMode: vi.fn(() => false),
    mockEnsureDemoStore: vi.fn(() => storeRef),
    mockSetNuxtData: setNuxtDataMock,
    listsDataRef: dataRef,
    demoStoreRef: storeRef,
  };
});

mockNuxtImport("useNuxtData", () => mockUseNuxtData);
mockNuxtImport("refreshNuxtData", () => mockRefreshNuxtData);
mockNuxtImport("$fetch", () => mockDollarFetch);

vi.mock("../../../../app/lib/demo", async () => {
  const actual = await vi.importActual<typeof import("../../../../app/lib/demo")>("../../../../app/lib/demo");
  return {
    ...actual,
    isDemoMode: () => mockIsDemoMode(),
    ensureDemoStore: () => mockEnsureDemoStore(),
    setNuxtData: mockSetNuxtData,
  };
});

import { useShoppingLists } from "../../../../app/composables/useShoppingLists";

function listFixture(
  id: string,
  name: string,
  order: number,
): ShoppingListWithOrder {
  return {
    id,
    name,
    order,
    createdAt: testDate,
    updatedAt: testDate,
    items: [],
    _count: { items: 0 },
  };
}

describe("useShoppingLists", () => {
  const mockLists: ShoppingListWithOrder[] = [
    listFixture("list-1", "Groceries", 1),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsDemoMode.mockReturnValue(false);
    listsDataRef.value = [...mockLists];
    demoStoreRef.value = { shoppingLists: [...mockLists] };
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

  describe("reorderShoppingList", () => {
    const orderedLists = [
      listFixture("A", "A", 0),
      listFixture("B", "B", 1),
      listFixture("C", "C", 2),
    ];

    function seedLists(lists = orderedLists) {
      listsDataRef.value = lists.map(list => ({ ...list }));
      demoStoreRef.value = { shoppingLists: lists.map(list => ({ ...list })) };
    }

    it("swaps with the neighbor in demo mode", async () => {
      mockIsDemoMode.mockReturnValue(true);
      seedLists();

      const { reorderShoppingList } = useShoppingLists();
      await reorderShoppingList("B", "up");

      const sorted = [...demoStoreRef.value.shoppingLists].sort(
        (a, b) => (a.order || 0) - (b.order || 0),
      );
      expect(sorted.map(list => list.id)).toEqual(["B", "A", "C"]);
      expect(sorted.map(list => list.order)).toEqual([0, 1, 2]);
      expect(
        [...(listsDataRef.value ?? [])].sort((a, b) => (a.order || 0) - (b.order || 0)).map(list => list.id),
      ).toEqual(["B", "A", "C"]);
    });

    it("sends the swapped order to the API in live mode", async () => {
      seedLists();
      mockDollarFetch.mockResolvedValue({ success: true });

      const { reorderShoppingList } = useShoppingLists();
      await reorderShoppingList("B", "up");

      expect(mockDollarFetch).toHaveBeenCalledWith("/api/shopping-lists/reorder", {
        method: "PUT",
        body: { listIds: ["B", "A", "C"] },
      });
      expect(mockRefreshNuxtData).toHaveBeenCalledWith("native-shopping-lists");
    });

    it("does nothing when moving the first list up", async () => {
      mockIsDemoMode.mockReturnValue(true);
      seedLists();

      const { reorderShoppingList } = useShoppingLists();
      await reorderShoppingList("A", "up");

      expect(mockSetNuxtData).not.toHaveBeenCalled();
      expect(mockDollarFetch).not.toHaveBeenCalled();
      expect(demoStoreRef.value.shoppingLists.map(list => list.id)).toEqual(["A", "B", "C"]);
    });

    it("does nothing when moving the last list down", async () => {
      seedLists();

      const { reorderShoppingList } = useShoppingLists();
      await reorderShoppingList("C", "down");

      expect(mockDollarFetch).not.toHaveBeenCalled();
      expect((listsDataRef.value ?? []).map(list => list.id)).toEqual(["A", "B", "C"]);
    });

    it("does not persist when the list is missing", async () => {
      mockIsDemoMode.mockReturnValue(true);
      seedLists();

      const { reorderShoppingList } = useShoppingLists();
      await reorderShoppingList("missing", "up");

      expect(mockSetNuxtData).not.toHaveBeenCalled();
      expect(demoStoreRef.value.shoppingLists.map(list => list.id)).toEqual(["A", "B", "C"]);
    });
  });
});
