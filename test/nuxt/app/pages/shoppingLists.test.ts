import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

import ShoppingLists from "../../../../app/pages/shoppingLists.vue";

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const {
  listsDataRef,
  reorderItemFn,
  showErrorFn,
  emptyLists,
  emptyIntegrations,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref, computed } = require("vue");
  return {
    listsDataRef: ref([]),
    reorderItemFn: vi.fn(),
    showErrorFn: vi.fn(),
    emptyLists: computed(() => []),
    emptyIntegrations: computed(() => []),
  };
});

mockNuxtImport("useNuxtData", () => (key: string) => {
  if (key === "native-shopping-lists")
    return { data: listsDataRef };
  return { data: ref(null) };
});

vi.mock("~/composables/useAlertToast", () => ({
  useAlertToast: () => ({
    showError: showErrorFn,
    showWarning: vi.fn(),
    showSuccess: vi.fn(),
  }),
}));

vi.mock("~/composables/useClientPreferences", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue");
  return {
    useAppLayout: () => ({
      pageHeaderClass: "",
      isWideLandscape: ref(false),
      isPortrait: ref(false),
      isPhone: ref(false),
      isShortScreen: ref(false),
      dialogPanelClass: () => "",
      dialogBarClass: "",
    }),
  };
});

vi.mock("~/composables/useStableDate", () => ({
  useStableDate: () => ({
    parseStableDate: (value: string | Date) => value instanceof Date ? value : new Date(value),
    getStableDate: () => new Date("2026-01-26T12:00:00Z"),
  }),
}));

vi.mock("~/composables/useShoppingLists", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue");
  return {
    useShoppingLists: () => ({
      shoppingLists: listsDataRef,
      loading: ref(false),
      createShoppingList: vi.fn(),
      updateShoppingList: vi.fn(),
      deleteShoppingList: vi.fn(),
      addItemToList: vi.fn(),
      updateShoppingListItem: vi.fn(),
      reorderItem: reorderItemFn,
      reorderShoppingList: vi.fn(),
      deleteCompletedItems: vi.fn(),
    }),
  };
});

vi.mock("~/composables/useShoppingIntegrations", () => ({
  useShoppingIntegrations: () => ({
    shoppingLists: emptyLists,
    shoppingIntegrations: emptyIntegrations,
    updateItemOptimistically: vi.fn(),
    addItemOptimistically: vi.fn(),
    toggleItemOptimistically: vi.fn(),
    clearCompletedOptimistically: vi.fn(),
  }),
}));

const testDate = new Date("2026-01-26T12:00:00Z");

function createList() {
  return {
    id: "list-1",
    name: "Groceries",
    order: 0,
    createdAt: testDate,
    updatedAt: testDate,
    items: [
      {
        id: "item-a",
        name: "Apples",
        checked: false,
        order: 0,
        notes: null,
        quantity: 1,
        unit: null,
        shoppingListId: "list-1",
        createdAt: testDate,
        updatedAt: testDate,
      },
      {
        id: "item-b",
        name: "Bread",
        checked: false,
        order: 1,
        notes: null,
        quantity: 1,
        unit: null,
        shoppingListId: "list-1",
        createdAt: testDate,
        updatedAt: testDate,
      },
    ],
    _count: { items: 2 },
  };
}

describe("ShoppingLists page reorder item rollback", () => {
  const mounted: Awaited<ReturnType<typeof mountSuspended>>[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    listsDataRef.value = [createList()];
    reorderItemFn.mockReset().mockRejectedValue(new Error("reorder failed"));
  });

  afterEach(() => {
    mounted.splice(0).forEach(wrapper => wrapper.unmount());
  });

  it("restores item order when native reorder request fails", async () => {
    const wrapper = await mountSuspended(ShoppingLists, {
      global: {
        stubs: {
          GlobalDateHeader: true,
          GlobalFloatingActionButton: true,
          ShoppingListDialog: true,
          ShoppingListItemDialog: true,
          GlobalList: {
            name: "GlobalList",
            emits: ["reorder-item"],
            template: "<div class=\"global-list-stub\" />",
          },
        },
      },
    });
    mounted.push(wrapper);
    await nextTick();

    const list = wrapper.findComponent({ name: "GlobalList" });
    expect(list.exists()).toBe(true);
    await list.vm.$emit("reorder-item", "item-b", "up");
    await vi.waitFor(() => expect(reorderItemFn).toHaveBeenCalledWith("item-b", "up"));

    expect(listsDataRef.value[0]?.items?.map((item: { id: string }) => item.id)).toEqual(["item-a", "item-b"]);
    expect(showErrorFn).toHaveBeenCalled();
  });
});
