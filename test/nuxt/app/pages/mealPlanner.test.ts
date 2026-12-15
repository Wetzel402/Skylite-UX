import { CalendarDate } from "@internationalized/date";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { format, parseISO } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, nextTick, ref } from "vue";

import type { Integration } from "~/types/database";
import type { MealPlanEntry, MealRecipe } from "~/types/integrations";

import MealEntryDialog from "../../../../app/components/meal/mealEntryDialog.vue";
import MealRecipeDialog from "../../../../app/components/meal/mealRecipeDialog.vue";
import { formatAppDateKey, fromAppCalendarDate } from "../../../../app/lib/appTimezone";
import MealPlanner from "../../../../app/pages/mealPlanner.vue";
import {
  setBrowserTimezone,
  setTimezoneRegistered,
} from "../../../../app/types/global";

const ALL_MEAL_CAPABILITIES = ["get_meals", "add_meals", "edit_meals", "delete_meals", "search_recipes", "random_recipes", "view_recipes", "add_to_shopping"];

const {
  setMealPlannerViewFn,
  capabilities,
  createMealFn,
  updateMealFn,
  deleteMealFn,
  mealsByEventIdRef,
} = vi.hoisted(() => ({
  setMealPlannerViewFn: vi.fn(),
  capabilities: new Set<string>(),
  createMealFn: vi.fn(),
  updateMealFn: vi.fn(),
  deleteMealFn: vi.fn(),
  mealsByEventIdRef: { value: new Map<string, MealPlanEntry>() },
}));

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

const entry: MealPlanEntry = {
  id: "10",
  integrationId: "meal-1",
  date: "2026-11-05",
  entryType: "dinner",
  title: "Soup",
  text: "",
  recipe,
};

const otherEntry: MealPlanEntry = {
  ...entry,
  id: "11",
  title: "Salad",
  entryType: "lunch",
};

mockNuxtImport("useViewPreferences", () => () => ({
  calendarView: ref("week"),
  mealPlannerView: ref("week"),
  setCalendarView: vi.fn(),
  setMealPlannerView: setMealPlannerViewFn,
}));

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("~/composables/useMealPlans", async importOriginal => ({
  ...await importOriginal<typeof import("~/composables/useMealPlans")>(),
  useMealPlans: () => ({
    mealIntegrations: computed(() => [{ id: "meal-1", name: "Mealie", types: ["meal"], enabled: true }]),
    hasMealIntegrations: computed(() => true),
    mealsByEventId: computed(() => mealsByEventIdRef.value),
    hasMealCapability: (_integrationId: string, capability: string) => capabilities.has(capability),
    trackMealRange: () => computed(() => []),
    getRangeLoadError: () => null,
    retryRangeLoad: vi.fn(),
    createMeal: createMealFn,
    updateMeal: updateMealFn,
    deleteMeal: deleteMealFn,
    searchRecipes: vi.fn().mockResolvedValue([]),
    getRandomRecipe: vi.fn().mockResolvedValue(null),
    getRecipe: vi.fn().mockResolvedValue(recipe),
    getShoppingListOptions: vi.fn().mockResolvedValue([]),
    addRecipeToShoppingList: vi.fn(),
  }),
}));

const pendingNavigations: Promise<unknown>[] = [];
let replaceSpy: ReturnType<typeof vi.spyOn> | undefined;

beforeEach(() => {
  capabilities.clear();
  ALL_MEAL_CAPABILITIES.forEach(capability => capabilities.add(capability));
  createMealFn.mockReset();
  updateMealFn.mockReset();
  deleteMealFn.mockReset();
  mealsByEventIdRef.value = new Map([
    [`${entry.integrationId}:${entry.id}`, entry],
    [`${otherEntry.integrationId}:${otherEntry.id}`, otherEntry],
  ]);
  pendingNavigations.length = 0;
  const router = useRouter();
  const replace = router.replace.bind(router);
  replaceSpy = vi.spyOn(router, "replace").mockImplementation((to) => {
    const navigation = replace(to);
    pendingNavigations.push(navigation);
    return navigation;
  });
});

afterEach(async () => {
  await Promise.allSettled(pendingNavigations.splice(0));
  replaceSpy?.mockRestore();
  replaceSpy = undefined;
});

function setCapabilities(list: string[]) {
  capabilities.clear();
  list.forEach(capability => capabilities.add(capability));
}

const integrations: Integration[] = [{
  id: "meal-1",
  name: "Mealie",
  types: ["meal"],
  service: "mealie",
  apiKey: null,
  baseUrl: null,
  icon: null,
  enabled: true,
  settings: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
}];

describe("Meal planning capabilities", () => {
  it("shows the add button only when an integration can add meals", async () => {
    const withAdd = await mountSuspended(MealPlanner, {
      route: "/mealPlanner",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });
    expect(withAdd.findComponent({ name: "GlobalFloatingActionButton" }).exists()).toBe(true);

    setCapabilities(["get_meals"]);
    const withoutAdd = await mountSuspended(MealPlanner, {
      route: "/mealPlanner",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });
    expect(withoutAdd.findComponent({ name: "GlobalFloatingActionButton" }).exists()).toBe(false);
  });

  it("shows the random recipe button only with random_recipes", async () => {
    const props = { isOpen: true, entry: null, defaultDate: "2026-11-05", integrations };
    const withRandom = await mountSuspended(MealEntryDialog, { props });
    expect(withRandom.find("[aria-label='Pick a random recipe']").exists()).toBe(true);

    setCapabilities(ALL_MEAL_CAPABILITIES.filter(capability => capability !== "random_recipes"));
    const withoutRandom = await mountSuspended(MealEntryDialog, { props });
    expect(withoutRandom.find("[aria-label='Pick a random recipe']").exists()).toBe(false);
    expect(withoutRandom.find("input[placeholder='Search recipes']").exists()).toBe(true);
  });

  it("hides recipe search, delete and update when the integration lacks them", async () => {
    setCapabilities(["get_meals", "add_meals"]);
    const wrapper = await mountSuspended(MealEntryDialog, {
      props: { isOpen: true, entry: { ...entry, recipe: null }, defaultDate: "2026-11-05", integrations },
    });

    const buttons = wrapper.findAll("button").map(button => button.text());
    expect(buttons).not.toContain("Delete");
    expect(buttons).not.toContain("Update Meal");
    expect(wrapper.find("input[placeholder='Search recipes']").exists()).toBe(false);
  });

  it("shows add ingredients to list only with add_to_shopping", async () => {
    const withShopping = await mountSuspended(MealRecipeDialog, { props: { entry } });
    await vi.waitFor(() => expect(withShopping.text()).toContain("Add ingredients to list"));

    setCapabilities(ALL_MEAL_CAPABILITIES.filter(capability => capability !== "add_to_shopping"));
    const withoutShopping = await mountSuspended(MealRecipeDialog, { props: { entry } });
    await vi.waitFor(() => expect(withoutShopping.text()).toContain("1 onion"));
    expect(withoutShopping.text()).not.toContain("Add ingredients to list");
  });
});

describe("Meal Planner deep link", () => {
  afterEach(() => {
    setTimezoneRegistered(false);
    setBrowserTimezone("");
  });

  it("opens the linked date and view without changing the saved view", async () => {
    setTimezoneRegistered(true);
    setBrowserTimezone("America/Los_Angeles");
    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner?date=2026-03-08&view=day",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });

    expect(formatAppDateKey(useState<Date>("meal-current-date").value)).toBe("2026-03-08");
    expect(wrapper.findComponent({ name: "GlobalDayView" }).exists()).toBe(true);
    expect(wrapper.findComponent({ name: "GlobalWeekView" }).exists()).toBe(false);
    expect(setMealPlannerViewFn).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(useRoute().query).toEqual({}));
  });

  it("opens the saved view without a deep link", async () => {
    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });

    expect(wrapper.findComponent({ name: "GlobalWeekView" }).exists()).toBe(true);
    expect(wrapper.findComponent({ name: "GlobalDayView" }).exists()).toBe(false);
    expect(setMealPlannerViewFn).not.toHaveBeenCalled();
  });

  it("labels the agenda header with the range it renders", async () => {
    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner?date=2026-11-03&view=agenda",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });

    const renderedDays = wrapper.findAll("[data-date]").map(day => parseISO(day.attributes("data-date") ?? ""));
    expect(renderedDays).toHaveLength(30);
    const expected = `${format(renderedDays[0]!, "MMM")} - ${format(renderedDays.at(-1)!, "MMM yyyy")}`;
    expect(expected).toBe("Oct - Nov 2026");
    expect(wrapper.find("h2").text().replace(/\s+/g, " ")).toBe(expected);
  });

  it("defaults Add meal to the navigated currentDate in week view", async () => {
    setTimezoneRegistered(true);
    setBrowserTimezone("America/Chicago");
    const cell = fromAppCalendarDate(new CalendarDate(2026, 11, 10));

    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner?view=week",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });
    useState<Date>("meal-current-date").value = cell;
    await nextTick();

    await wrapper.findComponent({ name: "GlobalFloatingActionButton" }).vm.$emit("click");
    await nextTick();

    const dialog = wrapper.findComponent({ name: "MealEntryDialog" });
    expect(dialog.props("isOpen")).toBe(true);
    expect(dialog.props("defaultDate")).toBe("2026-11-10");
  });

  it("defaults Add meal to the app calendar day of the Tokyo cell", async () => {
    setTimezoneRegistered(true);
    setBrowserTimezone("Asia/Tokyo");
    const cell = fromAppCalendarDate(new CalendarDate(2026, 1, 15));
    expect(cell.toISOString()).toBe("2026-01-14T15:00:00.000Z");

    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner?view=day",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });
    useState<Date>("meal-current-date").value = cell;
    await nextTick();

    await wrapper.findComponent({ name: "GlobalFloatingActionButton" }).vm.$emit("click");
    await nextTick();

    const dialog = wrapper.findComponent({ name: "MealEntryDialog" });
    expect(dialog.props("isOpen")).toBe(true);
    expect(dialog.props("defaultDate")).toBe("2026-01-15");
  });
});

describe("Meal Planner editor sessions", () => {
  const savePayload = {
    integrationId: "meal-1",
    input: {
      date: "2026-11-10",
      entryType: "dinner" as const,
      title: "Tacos",
      text: "",
      recipeId: null,
    },
  };

  it("keeps a later editor open when an earlier save finishes after cancel", async () => {
    let resolveCreate: ((value: MealPlanEntry) => void) | undefined;
    createMealFn.mockImplementation(() => new Promise((resolve) => {
      resolveCreate = resolve;
    }));

    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner?date=2026-11-10&view=week",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });

    await wrapper.findComponent({ name: "GlobalFloatingActionButton" }).vm.$emit("click");
    await nextTick();
    const dialog = wrapper.findComponent({ name: "MealEntryDialog" });
    dialog.vm.$emit("save", savePayload);
    await nextTick();
    expect(dialog.props("saving")).toBe(true);

    dialog.vm.$emit("close");
    await nextTick();
    expect(dialog.props("isOpen")).toBe(false);

    await wrapper.findComponent({ name: "GlobalFloatingActionButton" }).vm.$emit("click");
    await nextTick();
    expect(dialog.props("isOpen")).toBe(true);
    expect(dialog.props("entry")).toBeNull();

    resolveCreate?.({ ...entry, id: "12", title: "Tacos", date: "2026-11-10" });
    await vi.waitFor(() => expect(createMealFn).toHaveBeenCalledTimes(1));
    await nextTick();

    expect(dialog.props("isOpen")).toBe(true);
    expect(dialog.props("entry")).toBeNull();
    expect(dialog.props("saving")).toBe(false);
  });

  it("closes the editor after save when the session is still current", async () => {
    createMealFn.mockResolvedValue({ ...entry, id: "12", title: "Tacos" });

    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner?date=2026-11-10&view=week",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });

    await wrapper.findComponent({ name: "GlobalFloatingActionButton" }).vm.$emit("click");
    await nextTick();
    const dialog = wrapper.findComponent({ name: "MealEntryDialog" });
    dialog.vm.$emit("save", savePayload);
    await vi.waitFor(() => expect(dialog.props("isOpen")).toBe(false));
    expect(createMealFn).toHaveBeenCalledTimes(1);
  });

  it("keeps a later editor open when an earlier delete finishes after cancel", async () => {
    let resolveDelete: (() => void) | undefined;
    deleteMealFn.mockImplementation(() => new Promise<void>((resolve) => {
      resolveDelete = () => resolve();
    }));

    const wrapper = await mountSuspended(MealPlanner, {
      route: "/mealPlanner?date=2026-11-05&view=day",
      global: { stubs: { MealEntryDialog: true, MealRecipeDialog: true } },
    });

    const dialog = wrapper.findComponent({ name: "MealEntryDialog" });
    await wrapper.findComponent({ name: "GlobalDayView" }).vm.$emit(
      "event-click",
      { id: `${entry.integrationId}:${entry.id}` },
    );
    await nextTick();
    expect(dialog.props("isOpen")).toBe(true);
    expect(dialog.props("entry")).toEqual(entry);

    dialog.vm.$emit("delete", entry);
    await nextTick();
    expect(dialog.props("saving")).toBe(true);

    dialog.vm.$emit("close");
    await nextTick();
    expect(dialog.props("isOpen")).toBe(false);

    await wrapper.findComponent({ name: "GlobalDayView" }).vm.$emit(
      "event-click",
      { id: `${otherEntry.integrationId}:${otherEntry.id}` },
    );
    await nextTick();
    expect(dialog.props("isOpen")).toBe(true);
    expect(dialog.props("entry")).toEqual(otherEntry);

    resolveDelete?.();
    await vi.waitFor(() => expect(deleteMealFn).toHaveBeenCalledTimes(1));
    await nextTick();

    expect(dialog.props("isOpen")).toBe(true);
    expect(dialog.props("entry")).toEqual(otherEntry);
    expect(dialog.props("saving")).toBe(false);
  });
});
