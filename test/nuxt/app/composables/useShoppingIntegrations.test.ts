import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { consola } from "consola";

import type { Integration } from "~/types/database";

vi.mock("consola", () => ({
  consola: {
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const testDate = new Date("2026-01-26T12:00:00Z");

const {
  mockUseIntegrations,
  mockUseSyncManager,
  integrationsRef,
  getCachedIntegrationDataFn,
  setCachedIntegrationDataFn,
  getServiceFn,
  triggerImmediateSyncFn,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue");
  const intRef = ref([]);
  const getCachedFn = vi.fn(() => null as unknown);
  const setCachedFn = vi.fn();
  const getService = vi.fn(() => null as unknown);
  const triggerSync = vi.fn(() => Promise.resolve());

  const useIntegrationsMock = () => ({
    integrations: intRef,
    loading: ref(false),
    error: ref(null),
    getService,
    getIntegrationLabel: (id: string) => id,
    getIntegrationsByType: (type: string) =>
      intRef.value.filter((i: Integration) => i.enabled && i.types.includes(type)),
  });

  const useSyncManagerMock = () => ({
    getCachedIntegrationData: getCachedFn,
    setCachedIntegrationData: setCachedFn,
    triggerImmediateSync: triggerSync,
  });

  return {
    mockUseIntegrations: useIntegrationsMock,
    mockUseSyncManager: useSyncManagerMock,
    integrationsRef: intRef,
    getCachedIntegrationDataFn: getCachedFn,
    setCachedIntegrationDataFn: setCachedFn,
    getServiceFn: getService,
    triggerImmediateSyncFn: triggerSync,
  };
});

mockNuxtImport("useIntegrations", () => mockUseIntegrations);
mockNuxtImport("useSyncManager", () => mockUseSyncManager);

import {
  removeTemporaryShoppingItem,
  restoreClearedShoppingItems,
  restoreShoppingItemFields,
  shoppingItemFieldsFromUpdate,
  useShoppingIntegrations,
} from "../../../../app/composables/useShoppingIntegrations";

describe("useShoppingIntegrations", () => {
  const mockShoppingIntegration: Integration = {
    id: "int-shop-1",
    name: "Mealie",
    types: ["shopping"],
    service: "mealie",
    apiKey: null,
    baseUrl: null,
    icon: null,
    enabled: true,
    settings: null,
    createdAt: testDate,
    updatedAt: testDate,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    integrationsRef.value = [mockShoppingIntegration];
    getCachedIntegrationDataFn.mockReturnValue(null);
    setCachedIntegrationDataFn.mockClear();
    getServiceFn.mockReturnValue(null);
  });

  it("should return empty allShoppingLists when getCachedIntegrationData returns null", () => {
    const { shoppingLists } = useShoppingIntegrations();
    expect(shoppingLists.value).toEqual([]);
  });

  it("should merge integration lists from getCachedIntegrationData into allShoppingLists", () => {
    const cachedLists = [
      {
        id: "list-1",
        name: "From Mealie",
        order: 1,
        createdAt: testDate,
        updatedAt: testDate,
        items: [],
        _count: { items: 0 },
      },
    ];
    getCachedIntegrationDataFn.mockReturnValue(cachedLists);

    const { shoppingLists } = useShoppingIntegrations();

    expect(shoppingLists.value).toHaveLength(1);
    expect(shoppingLists.value[0]!.id).toBe("list-1");
    expect(shoppingLists.value[0]!.source).toBe("integration");
    expect(shoppingLists.value[0]!.integrationId).toBe("int-shop-1");
    expect(shoppingLists.value[0]!.integrationName).toBe("Mealie");
  });

  it("should filter to shopping type and enabled in shoppingIntegrations", () => {
    const { shoppingIntegrations } = useShoppingIntegrations();
    expect(shoppingIntegrations.value).toHaveLength(1);
    expect(shoppingIntegrations.value[0]!.types).toContain("shopping");
    expect(shoppingIntegrations.value[0]!.enabled).toBe(true);
  });

  it("resolves the shopping service at call time after services finish initializing", async () => {
    getServiceFn.mockReturnValue(null);
    const { addItemToList } = useShoppingIntegrations();

    const milkItem = {
      name: "Milk",
      order: 0,
      checked: false,
      notes: null,
      quantity: 0,
      unit: null,
      label: null,
      food: null,
    };

    await expect(addItemToList("int-shop-1", "list-1", milkItem)).rejects.toThrow(
      "Integration service not found for int-shop-1",
    );

    const addItem = vi.fn().mockResolvedValue({
      id: "item-1",
      name: "Milk",
      quantity: 0,
      unit: null,
      notes: null,
      checked: false,
      order: 0,
      label: null,
      food: null,
    });
    getServiceFn.mockReturnValue({ addItemToList: addItem });

    await expect(addItemToList("int-shop-1", "list-1", milkItem)).resolves.toMatchObject({
      id: "item-1",
      name: "Milk",
    });
    expect(addItem).toHaveBeenCalledWith("list-1", expect.objectContaining({ name: "Milk" }));
  });

  it("asks the server to re-sync after successful item changes", async () => {
    const item = {
      id: "item-1",
      name: "Milk",
      quantity: 1,
      unit: null,
      notes: null,
      checked: false,
      order: 0,
      label: null,
      food: null,
    };
    getServiceFn.mockReturnValue({
      addItemToList: vi.fn().mockResolvedValue(item),
      updateShoppingListItem: vi.fn().mockResolvedValue({ ...item, quantity: 2 }),
      toggleItem: vi.fn().mockResolvedValue({ ...item, checked: true }),
      deleteShoppingListItems: vi.fn().mockResolvedValue(undefined),
    });
    const { addItemToList, updateShoppingListItem, toggleItem, clearCompletedItems } = useShoppingIntegrations();

    await addItemToList("int-shop-1", "list-1", { ...item, notes: null });
    await updateShoppingListItem("int-shop-1", "item-1", { quantity: 2 });
    await toggleItem("int-shop-1", "item-1", true);
    await clearCompletedItems("int-shop-1", "list-1", ["item-1"]);

    expect(triggerImmediateSyncFn).toHaveBeenCalledTimes(4);
    expect(triggerImmediateSyncFn).toHaveBeenCalledWith("int-shop-1");
  });

  it("does not re-sync when an item change fails", async () => {
    getServiceFn.mockReturnValue({
      toggleItem: vi.fn().mockRejectedValue(new Error("boom")),
      getShoppingLists: vi.fn().mockResolvedValue([]),
    });
    const { toggleItem } = useShoppingIntegrations();

    await expect(toggleItem("int-shop-1", "item-1", true)).rejects.toThrow("boom");
    expect(triggerImmediateSyncFn).not.toHaveBeenCalled();
  });

  it("keeps the mutation result when background sync fails", async () => {
    const item = {
      id: "item-1",
      name: "Milk",
      quantity: 1,
      unit: null,
      notes: null,
      checked: false,
      order: 0,
      label: null,
      food: null,
    };
    getServiceFn.mockReturnValue({
      addItemToList: vi.fn().mockResolvedValue(item),
    });
    triggerImmediateSyncFn.mockRejectedValueOnce(new Error("sync down"));
    const { addItemToList } = useShoppingIntegrations();

    await expect(addItemToList("int-shop-1", "list-1", { ...item, notes: null })).resolves.toMatchObject({
      id: "item-1",
      name: "Milk",
    });
    expect(triggerImmediateSyncFn).toHaveBeenCalledWith("int-shop-1");
    await vi.waitFor(() => {
      expect(consola.warn).toHaveBeenCalledWith(
        expect.stringContaining("Background sync failed for integration int-shop-1"),
        expect.any(Error),
      );
    });
  });

  it("does not wait for background sync to settle", async () => {
    const item = {
      id: "item-1",
      name: "Milk",
      quantity: 1,
      unit: null,
      notes: null,
      checked: false,
      order: 0,
      label: null,
      food: null,
    };
    getServiceFn.mockReturnValue({
      addItemToList: vi.fn().mockResolvedValue(item),
    });
    let resolveSync: (() => void) | undefined;
    const pendingSync = new Promise<void>((resolve) => {
      resolveSync = resolve;
    });
    triggerImmediateSyncFn.mockReturnValueOnce(pendingSync);
    const { addItemToList } = useShoppingIntegrations();

    await expect(addItemToList("int-shop-1", "list-1", { ...item, notes: null })).resolves.toMatchObject({
      id: "item-1",
      name: "Milk",
    });
    expect(triggerImmediateSyncFn).toHaveBeenCalledWith("int-shop-1");
    resolveSync?.();
    await pendingSync;
  });

  it("restores only the failed operation fields onto the current cached item", () => {
    const previous = {
      id: "item-1",
      name: "Milk",
      checked: false,
      quantity: 1,
      unit: null,
      notes: null,
      order: 0,
      label: null,
      food: null,
    };
    const current = {
      ...previous,
      checked: true,
      quantity: 3,
    };

    expect(restoreShoppingItemFields(current, previous, ["checked"])).toEqual({
      ...current,
      checked: false,
    });
    expect(shoppingItemFieldsFromUpdate({ quantity: 3 })).toEqual(["quantity"]);
    expect(restoreShoppingItemFields(current, previous, shoppingItemFieldsFromUpdate({ quantity: 3 }))).toEqual({
      ...current,
      quantity: 1,
    });
  });

  it("removes only a failed temp add while preserving newer cached changes", () => {
    const lists = [
      {
        id: "list-1",
        name: "Groceries",
        order: 0,
        createdAt: testDate,
        updatedAt: testDate,
        items: [
          {
            id: "item-1",
            name: "Milk",
            checked: true,
            quantity: 1,
            unit: null,
            notes: null,
            order: 0,
            label: null,
            food: null,
          },
          {
            id: "temp-1",
            name: "Eggs",
            checked: false,
            quantity: 1,
            unit: null,
            notes: null,
            order: 1,
            label: null,
            food: null,
          },
        ],
        _count: { items: 2 },
      },
      {
        id: "list-2",
        name: "Hardware",
        order: 1,
        createdAt: testDate,
        updatedAt: testDate,
        items: [
          {
            id: "item-2",
            name: "Nails",
            checked: true,
            quantity: 1,
            unit: null,
            notes: null,
            order: 0,
            label: null,
            food: null,
          },
        ],
        _count: { items: 1 },
      },
    ];

    const next = removeTemporaryShoppingItem(lists, "list-1", "temp-1");
    expect(next[0]!.items?.map(item => item.id)).toEqual(["item-1"]);
    expect(next[0]!._count?.items).toBe(1);
    expect(next[0]!.items?.[0]?.checked).toBe(true);
    expect(next[1]!.items?.[0]?.checked).toBe(true);
  });

  it("restores only cleared items and keeps newer changes from other updates", () => {
    const previousLists = [
      {
        id: "list-1",
        name: "Groceries",
        order: 0,
        createdAt: testDate,
        updatedAt: testDate,
        items: [
          {
            id: "item-1",
            name: "Milk",
            checked: true,
            quantity: 1,
            unit: null,
            notes: null,
            order: 0,
            label: null,
            food: null,
          },
          {
            id: "item-2",
            name: "Bread",
            checked: false,
            quantity: 1,
            unit: null,
            notes: null,
            order: 1,
            label: null,
            food: null,
          },
        ],
        _count: { items: 2 },
      },
      {
        id: "list-2",
        name: "Hardware",
        order: 1,
        createdAt: testDate,
        updatedAt: testDate,
        items: [
          {
            id: "item-3",
            name: "Nails",
            checked: false,
            quantity: 1,
            unit: null,
            notes: null,
            order: 0,
            label: null,
            food: null,
          },
        ],
        _count: { items: 1 },
      },
    ];
    const currentLists = [
      {
        id: "list-1",
        name: "Groceries",
        order: 0,
        createdAt: testDate,
        updatedAt: testDate,
        items: [
          {
            id: "item-2",
            name: "Bread",
            checked: false,
            quantity: 4,
            unit: null,
            notes: null,
            order: 1,
            label: null,
            food: null,
          },
        ],
        _count: { items: 1 },
      },
      {
        id: "list-2",
        name: "Hardware",
        order: 1,
        createdAt: testDate,
        updatedAt: testDate,
        items: [
          {
            id: "item-3",
            name: "Nails",
            checked: true,
            quantity: 1,
            unit: null,
            notes: null,
            order: 0,
            label: null,
            food: null,
          },
        ],
        _count: { items: 1 },
      },
    ];

    const next = restoreClearedShoppingItems(currentLists, previousLists, "list-1", ["item-1"]);
    expect(next[0]!.items?.map(item => item.id)).toEqual(["item-1", "item-2"]);
    expect(next[0]!.items?.[1]?.quantity).toBe(4);
    expect(next[1]!.items?.[0]?.checked).toBe(true);
  });

  it("does not apply a superseded toggle response over a newer successful result", async () => {
    const checkedItem = {
      id: "item-1",
      name: "Milk",
      checked: true,
      quantity: 0,
      unit: null,
      notes: null,
      order: 0,
      label: null,
      food: null,
    };
    const uncheckedItem = { ...checkedItem, checked: false };
    let resolveOn: (item: typeof checkedItem) => void = () => {};
    const onResponse = new Promise<typeof checkedItem>((resolve) => {
      resolveOn = resolve;
    });
    const toggleItemFn = vi.fn()
      .mockImplementationOnce(() => onResponse)
      .mockResolvedValueOnce(uncheckedItem);

    getServiceFn.mockReturnValue({ toggleItem: toggleItemFn });
    getCachedIntegrationDataFn.mockReturnValue([
      {
        id: "list-1",
        name: "Groceries",
        order: 0,
        createdAt: testDate,
        updatedAt: testDate,
        items: [uncheckedItem],
        _count: { items: 1 },
      },
    ]);

    const { toggleItem } = useShoppingIntegrations();
    const first = toggleItem("int-shop-1", "item-1", true);
    const second = toggleItem("int-shop-1", "item-1", false);
    await second;
    resolveOn(checkedItem);
    await first;

    const writes = setCachedIntegrationDataFn.mock.calls.map(call => call[2]);
    const lastWrite = writes.at(-1)?.[0]?.items?.[0];
    expect(lastWrite?.checked).toBe(false);
  });
});
