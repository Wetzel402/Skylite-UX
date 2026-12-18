import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, nextTick, ref } from "vue";

import type { MealRecipe } from "~/types/integrations";

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const { getShoppingListOptionsFn, addRecipeToShoppingListFn } = vi.hoisted(() => ({
  getShoppingListOptionsFn: vi.fn(),
  addRecipeToShoppingListFn: vi.fn(),
}));

vi.mock("~/composables/useMealPlans", async importOriginal => ({
  ...await importOriginal<typeof import("~/composables/useMealPlans")>(),
  useMealPlans: () => ({
    getShoppingListOptions: getShoppingListOptionsFn,
    addRecipeToShoppingList: addRecipeToShoppingListFn,
  }),
}));

import MealIngredientsToListDialog from "../../../../../app/components/meal/mealIngredientsToListDialog.vue";

const STORAGE_KEY = "skylite-meal-ingredients-last-list";

const recipe: MealRecipe = {
  id: "7",
  slug: "7",
  name: "Soup",
  description: null,
  imageUrl: null,
  totalTime: null,
  servings: null,
  prepTime: null,
  cookTime: null,
  ingredients: [{ id: "1", title: null, text: "1 onion" }],
  instructions: [],
};

const Host = defineComponent({
  components: { MealIngredientsToListDialog },
  setup() {
    const open = ref(true);
    const integrationId = ref("meal-1");
    return { open, recipe, integrationId };
  },
  template: `
    <MealIngredientsToListDialog
      v-if="open"
      :is-open="open"
      :integration-id="integrationId"
      :recipe="recipe"
      @close="open = false"
    />
  `,
});

describe("MealIngredientsToListDialog last used list", () => {
  const mounted: Awaited<ReturnType<typeof mountSuspended>>[] = [];

  beforeEach(() => {
    localStorage.clear();
    getShoppingListOptionsFn.mockReset().mockResolvedValue([
      { id: "list-hardware", name: "Hardware store" },
      { id: "list-groceries", name: "Groceries" },
      { id: "list-party", name: "Party supplies" },
    ]);
    addRecipeToShoppingListFn.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    mounted.splice(0).forEach(wrapper => wrapper.unmount());
    document.body.innerHTML = "";
    localStorage.clear();
  });

  async function mountHost() {
    const wrapper = await mountSuspended(Host, { attachTo: document.body });
    mounted.push(wrapper);
    await vi.waitFor(() => expect(wrapper.find("button[aria-label='Shopping list']").text()).toContain("Groceries"));
    return wrapper;
  }

  async function settle() {
    for (let i = 0; i < 5; i++)
      await nextTick();
  }

  async function chooseList(wrapper: Awaited<ReturnType<typeof mountSuspended>>, listId: string, label: string) {
    wrapper.findComponent({ name: "USelect" }).vm.$emit("update:modelValue", listId);
    await settle();
    expect(wrapper.find("button[aria-label='Shopping list']").text()).toContain(label);
  }

  it("stores the chosen list after Add closes and unmounts the dialog", async () => {
    const wrapper = await mountHost();
    await chooseList(wrapper, "list-party", "Party supplies");

    const addButton = wrapper.findAll("button").find(button => button.text().startsWith("Add"));
    expect(addButton).toBeTruthy();
    await addButton!.trigger("click");
    await vi.waitFor(() => expect(addRecipeToShoppingListFn).toHaveBeenCalledTimes(1));
    await settle();

    expect(addRecipeToShoppingListFn).toHaveBeenCalledWith("meal-1", "list-party", "7", recipe.ingredients);
    expect(wrapper.findComponent(MealIngredientsToListDialog).exists()).toBe(false);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")).toEqual({ "meal-1": "list-party" });
  });

  it("preselects the list stored for the integration when reopened", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ "meal-1": "list-party" }));
    const wrapper = await mountSuspended(Host, { attachTo: document.body });
    mounted.push(wrapper);
    await vi.waitFor(() => expect(wrapper.find("button[aria-label='Shopping list']").text()).toContain("Party supplies"));
  });

  it("prefers the new integration last-used list over a prior integration selection with the same id", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ "meal-2": "list-groceries" }));
    getShoppingListOptionsFn.mockImplementation(async (integrationId: string) => {
      if (integrationId === "meal-1") {
        return [
          { id: "list-shared", name: "Shared pantry" },
          { id: "list-hardware", name: "Hardware store" },
        ];
      }
      return [
        { id: "list-shared", name: "Shared pantry" },
        { id: "list-groceries", name: "Groceries" },
      ];
    });

    const wrapper = await mountSuspended(Host, { attachTo: document.body });
    mounted.push(wrapper);
    await vi.waitFor(() => expect(wrapper.find("button[aria-label='Shopping list']").text()).toContain("Shared pantry"));
    await chooseList(wrapper, "list-shared", "Shared pantry");

    wrapper.vm.integrationId = "meal-2";
    await settle();
    await vi.waitFor(() => expect(wrapper.find("button[aria-label='Shopping list']").text()).toContain("Groceries"));
  });
});
