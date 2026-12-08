import type { JsonObject } from "type-fest";

import { consola } from "consola";
import { addDays, addMilliseconds, format, parse } from "date-fns";

import type {
  ShoppingList,
  ShoppingListItem,
  UpdateShoppingListItemInput,
} from "~/types/database";
import type {
  IntegrationService,
  IntegrationStatus,
  MealEntryType,
  MealPlanEntry,
  MealPlanInput,
  MealRecipe,
  MealRecipeIngredient,
  MealRecipeSummary,
  MealShoppingListOption,
} from "~/types/integrations";

import { formatDurationMinutes, getIntegrationCapabilities, getMealSyncWindow, MEAL_ENTRY_TYPES } from "~/types/integrations";
import { MEAL_ENTRY_TYPE_OPTIONS } from "~/types/ui";

import type {
  TandoorIngredient,
  TandoorMealPlan,
  TandoorMealPlanInput,
  TandoorMealType,
  TandoorPaginated,
  TandoorRecipe,
  TandoorRecipeOverview,
  TandoorShoppingListEntry,
} from "../../../server/integrations/tandoor/types";

import { TandoorService as ServerTandoorService } from "../../../server/integrations/tandoor";

const DEFAULT_SHOPPING_LIST: MealShoppingListOption = { id: "default", name: "Shopping List" };

const MEAL_SLOT_TIMES: Record<MealEntryType, string> = {
  breakfast: "08:00",
  lunch: "12:00",
  dinner: "18:00",
  side: "18:00",
  snack: "15:00",
  drink: "12:00",
  dessert: "19:00",
};

class TandoorService implements IntegrationService {
  private integrationId: string;
  private apiKey: string;
  private baseUrl: string;
  private types: string[];
  private serverService: ServerTandoorService;

  private status: IntegrationStatus = {
    isConnected: false,
    lastChecked: new Date(),
  };

  constructor(integrationId: string, apiKey: string, baseUrl: string, types: string[] = []) {
    this.integrationId = integrationId;
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.types = types;
    this.serverService = new ServerTandoorService(integrationId);
  }

  private proxyPath(path: string): string {
    return `/api/integrations/tandoor/${path}`;
  }

  private mediaUrl(image: string | null): string | null {
    if (!image)
      return null;
    let pathname: string;
    try {
      pathname = new URL(image, "http://tandoor.invalid").pathname;
    }
    catch {
      return null;
    }
    const mediaIndex = pathname.indexOf("/media/");
    if (mediaIndex === -1)
      return null;
    return `${this.proxyPath(pathname.slice(mediaIndex + 1))}?integrationId=${this.integrationId}`;
  }

  private toEntryType(mealType: TandoorMealType | null | undefined): MealEntryType {
    const name = mealType?.name.trim().toLowerCase();
    return MEAL_ENTRY_TYPES.find(type => type === name) ?? "dinner";
  }

  private async resolveMealType(entryType: MealEntryType): Promise<TandoorMealType> {
    const mealTypes = await this.serverService.getMealTypes();
    const existing = mealTypes.find(mealType => mealType.name.trim().toLowerCase() === entryType);
    if (existing)
      return existing;
    return await this.serverService.createMealType({
      name: MEAL_ENTRY_TYPE_OPTIONS[entryType].label,
      order: MEAL_ENTRY_TYPES.indexOf(entryType),
      time: MEAL_SLOT_TIMES[entryType],
    });
  }

  private async retainOrResolveMealType(entry: MealPlanEntry, entryType: MealEntryType) {
    const mealTypeId = Number(entry.integrationData?.mealTypeId);
    if (Number.isFinite(mealTypeId) && mealTypeId > 0) {
      const existing = (await this.serverService.getMealTypes()).find(mealType => mealType.id === mealTypeId);
      if (existing)
        return existing;
      try {
        return await this.serverService.getMealType(mealTypeId);
      }
      catch (error) {
        consola.warn(
          `Tandoor Meal Plans: Failed to load meal type ${mealTypeId}; resolving by entry type`,
          error,
        );
      }
    }
    return this.resolveMealType(entryType);
  }

  private mealDateTime(date: string, mealType: TandoorMealType, entryType: MealEntryType): string {
    return `${date}T${(mealType.time || MEAL_SLOT_TIMES[entryType]).slice(0, 5)}`;
  }

  private applyMealDuration(fromDateTime: string, fromDate: string, toDate: string): string {
    const durationMs = Math.max(0, new Date(toDate).getTime() - new Date(fromDate).getTime());
    if (!durationMs)
      return fromDateTime;
    const start = parse(fromDateTime, "yyyy-MM-dd'T'HH:mm", new Date(0));
    return format(addMilliseconds(start, durationMs), "yyyy-MM-dd'T'HH:mm");
  }

  private mapRecipeSummary(recipe: TandoorRecipeOverview): MealRecipeSummary {
    return {
      id: String(recipe.id),
      slug: String(recipe.id),
      name: recipe.name,
      description: recipe.description || null,
      imageUrl: this.mediaUrl(recipe.image),
      totalTime: formatDurationMinutes((recipe.working_time ?? 0) + (recipe.waiting_time ?? 0)),
    };
  }

  private mapMealPlan(plan: TandoorMealPlan): MealPlanEntry {
    return {
      id: String(plan.id),
      integrationId: this.integrationId,
      date: plan.from_date.slice(0, 10),
      entryType: this.toEntryType(plan.meal_type),
      title: plan.title || plan.recipe?.name || "",
      text: plan.note || "",
      recipe: plan.recipe ? this.mapRecipeSummary(plan.recipe) : null,
      integrationData: {
        mealTypeId: plan.meal_type?.id ?? null,
      },
    };
  }

  private formatIngredient(ingredient: TandoorIngredient): string {
    const amount = !ingredient.no_amount && Number(ingredient.amount) ? String(Number(ingredient.amount)) : "";
    const parts = [amount, ingredient.unit?.name ?? "", ingredient.food?.name ?? "", ingredient.note ?? ""].filter(Boolean);
    return parts.length ? parts.join(" ") : ingredient.original_text ?? "";
  }

  private mapRecipe(recipe: TandoorRecipe): MealRecipe {
    const steps = [...(recipe.steps ?? [])].sort((a, b) => a.order - b.order);
    const ingredients: MealRecipeIngredient[] = [];
    let pendingTitle: string | null = null;
    for (const ingredient of steps.flatMap(step => [...step.ingredients].sort((a, b) => a.order - b.order))) {
      if (ingredient.is_header) {
        pendingTitle = ingredient.note || ingredient.food?.name || null;
        continue;
      }
      ingredients.push({
        id: String(ingredient.id),
        title: pendingTitle,
        text: this.formatIngredient(ingredient),
        integrationData: { id: ingredient.id },
      });
      pendingTitle = null;
    }

    return {
      ...this.mapRecipeSummary(recipe),
      servings: recipe.servings ? [recipe.servings, recipe.servings_text].filter(Boolean).join(" ") : null,
      prepTime: formatDurationMinutes(recipe.working_time),
      cookTime: formatDurationMinutes(recipe.waiting_time),
      ingredients,
      instructions: steps
        .filter(step => step.instruction?.trim() || step.name?.trim())
        .map(step => ({
          id: String(step.id),
          title: step.name || null,
          text: step.instruction ?? "",
        })),
    };
  }

  private parseStableDate(dateInput?: string | Date, fallback?: Date): Date {
    if (!dateInput)
      return fallback || new Date();
    return new Date(dateInput);
  }

  private getCurrentDate(): Date {
    return new Date();
  }

  async initialize(): Promise<void> {
    await this.validate();
  }

  async validate(): Promise<boolean> {
    try {
      await $fetch("/api/integrations/tandoor/shopping-list-entry/", {
        query: { integrationId: this.integrationId },
      });

      this.status = {
        isConnected: true,
        lastChecked: this.getCurrentDate(),
      };

      return true;
    }
    catch (error) {
      this.status = {
        isConnected: false,
        lastChecked: this.getCurrentDate(),
        error: error instanceof Error ? error.message : "Unknown error",
      };
      return false;
    }
  }

  async getStatus(): Promise<IntegrationStatus> {
    return this.status;
  }

  async testConnection(): Promise<boolean> {
    try {
      const url = `${this.baseUrl}/api/shopping-list-entry/`;
      const headers = {
        "Authorization": `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      };
      const response = await fetch(url, {
        method: "GET",
        headers,
      });
      if (!response.ok) {
        this.status = {
          isConnected: false,
          lastChecked: this.getCurrentDate(),
          error: `API error: ${response.status} ${response.statusText}`,
        };
        return false;
      }
      this.status = {
        isConnected: true,
        lastChecked: this.getCurrentDate(),
      };
      return true;
    }
    catch (error) {
      this.status = {
        isConnected: false,
        lastChecked: this.getCurrentDate(),
        error: error instanceof Error ? error.message : "Unknown error",
      };
      return false;
    }
  }

  async getCapabilities(): Promise<string[]> {
    return getIntegrationCapabilities("tandoor", this.types);
  }

  async getMealPlans(startDate?: string, endDate?: string): Promise<MealPlanEntry[]> {
    const syncWindow = getMealSyncWindow();
    const rangeStart = startDate ?? syncWindow.start;
    const rangeEnd = endDate ?? syncWindow.end;
    const providerEnd = format(addDays(parse(rangeEnd, "yyyy-MM-dd", new Date(0)), 1), "yyyy-MM-dd");
    const entries: MealPlanEntry[] = [];
    let page = 1;
    let hasNext = false;
    do {
      const response = await $fetch<TandoorPaginated<TandoorMealPlan>>(this.proxyPath("meal-plan/"), {
        query: {
          integrationId: this.integrationId,
          from_date: rangeStart,
          to_date: providerEnd,
          page_size: 100,
          page,
        },
      });

      if (!response || !Array.isArray(response.results)) {
        consola.warn("Tandoor Meal Plans: Service returned invalid response:", response);
        break;
      }

      entries.push(...response.results.map(plan => this.mapMealPlan(plan)));
      hasNext = Boolean(response.next);
      page++;
    } while (hasNext);

    return entries.filter(entry => entry.date >= rangeStart && entry.date <= rangeEnd);
  }

  async createMealPlan(input: MealPlanInput): Promise<MealPlanEntry> {
    const mealType = await this.resolveMealType(input.entryType);
    const recipe = input.recipeId ? await this.serverService.getRecipe(Number(input.recipeId)) : null;
    const dateTime = this.mealDateTime(input.date, mealType, input.entryType);
    const created = await this.serverService.createMealPlan({
      title: input.title,
      recipe: recipe ? { id: recipe.id, name: recipe.name } : null,
      servings: recipe?.servings || 1,
      note: input.text,
      from_date: dateTime,
      to_date: dateTime,
      meal_type: { id: mealType.id, name: mealType.name },
    });
    return this.mapMealPlan(created);
  }

  async updateMealPlan(entry: MealPlanEntry, input: MealPlanInput): Promise<MealPlanEntry> {
    const mealType = input.entryType === entry.entryType
      ? await this.retainOrResolveMealType(entry, input.entryType)
      : await this.resolveMealType(input.entryType);
    const recipeChanged = (input.recipeId ?? null) !== (entry.recipe?.id ?? null);
    const recipe = input.recipeId && recipeChanged ? await this.serverService.getRecipe(Number(input.recipeId)) : null;
    const scheduleChanged = input.date !== entry.date || input.entryType !== entry.entryType;
    const needsCurrent = scheduleChanged || (!recipeChanged && Boolean(input.recipeId));
    const current = needsCurrent
      ? await this.serverService.getMealPlan(Number(entry.id))
      : null;
    const payload: Partial<TandoorMealPlanInput> = {
      title: input.title,
      recipe: input.recipeId ? { id: Number(input.recipeId), name: recipe?.name ?? entry.recipe?.name ?? "" } : null,
      note: input.text,
      meal_type: { id: mealType.id, name: mealType.name },
    };

    if (recipeChanged) {
      payload.servings = recipe?.servings || 1;
    }
    else if (input.recipeId) {
      payload.servings = Number(current?.servings) || 1;
    }

    if (scheduleChanged) {
      const fromDateTime = this.mealDateTime(input.date, mealType, input.entryType);
      const fromSource = current?.from_date ?? "";
      const toSource = current?.to_date ?? "";
      payload.from_date = fromDateTime;
      payload.to_date = fromSource && toSource
        ? this.applyMealDuration(fromDateTime, fromSource, toSource)
        : fromDateTime;
    }

    const updated = await this.serverService.updateMealPlan(Number(entry.id), payload);
    return this.mapMealPlan(updated);
  }

  async deleteMealPlan(id: string): Promise<void> {
    await this.serverService.deleteMealPlan(Number(id));
  }

  async searchRecipes(query: string): Promise<MealRecipeSummary[]> {
    const recipes = await this.serverService.searchRecipes(query);
    return recipes.map(recipe => this.mapRecipeSummary(recipe));
  }

  async getRandomRecipe(): Promise<MealRecipeSummary | null> {
    const recipe = await this.serverService.getRandomRecipe();
    return recipe ? this.mapRecipeSummary(recipe) : null;
  }

  async getRecipe(slug: string): Promise<MealRecipe> {
    return this.mapRecipe(await this.serverService.getRecipe(Number(slug)));
  }

  async getShoppingListOptions(): Promise<MealShoppingListOption[]> {
    return [DEFAULT_SHOPPING_LIST];
  }

  async addRecipeToShoppingList(_listId: string, recipeId: string, ingredients?: MealRecipeIngredient[]): Promise<void> {
    const ingredientIds = ingredients?.flatMap((ingredient) => {
      const id = ingredient.integrationData?.id;
      return typeof id === "number" ? [id] : [];
    });
    await this.serverService.addRecipeToShopping(Number(recipeId), ingredientIds);
  }

  private mapShoppingItem(entry: TandoorShoppingListEntry, index = 0): ShoppingListItem {
    return {
      id: entry.id.toString(),
      name: entry.food?.name || "Unknown",
      checked: entry.checked,
      order: entry.order ?? index,
      notes: null,
      quantity: entry.amount,
      unit: entry.unit?.name || null,
      label: null,
      food: null,
      integrationData: entry as unknown as JsonObject,
    };
  }

  async getShoppingLists(): Promise<ShoppingList[]> {
    try {
      const entries: TandoorShoppingListEntry[] = [];
      let page = 1;
      let hasNext = false;
      do {
        const response = await $fetch<TandoorPaginated<TandoorShoppingListEntry>>(
          this.proxyPath("shopping-list-entry/"),
          {
            query: {
              integrationId: this.integrationId,
              page_size: 100,
              page,
            },
          },
        );

        if (!response || !Array.isArray(response.results)) {
          consola.warn(
            "Tandoor Shopping Lists: Service returned invalid response:",
            response,
          );
          break;
        }

        entries.push(...response.results);
        hasNext = Boolean(response.next);
        page++;
      } while (hasNext);

      const items: ShoppingListItem[] = entries.map(
        (entry, index) => this.mapShoppingItem(entry, index),
      );

      return [
        {
          id: DEFAULT_SHOPPING_LIST.id,
          name: DEFAULT_SHOPPING_LIST.name,
          order: 0,
          createdAt: this.parseStableDate(),
          updatedAt: this.parseStableDate(),
          items,
          _count: {
            items: items.length,
          },
        },
      ];
    }
    catch (error) {
      consola.error(
        "Tandoor Shopping Lists: Error fetching shopping lists:",
        error,
      );
      throw error;
    }
  }

  async getShoppingList(id: string): Promise<ShoppingList> {
    const lists = await this.getShoppingLists();
    const list = lists.find(l => l.id === id);

    if (!list) {
      throw new Error(`Shopping list with id ${id} not found`);
    }

    return list;
  }

  async addItemToList(
    listId: string,
    item: {
      name: string;
      quantity: number;
      unit?: string;
      notes?: string;
    },
  ): Promise<ShoppingListItem> {
    const tandoorItem = {
      food: { name: item.name },
      unit: item.unit ? { name: item.unit } : undefined,
      amount: item.quantity.toString(),
      list_recipe: undefined,
    };

    const createdEntry = await $fetch<TandoorShoppingListEntry>(
      "/api/integrations/tandoor/shopping-list-entry/",
      {
        method: "POST",
        query: { integrationId: this.integrationId },
        body: tandoorItem,
      },
    );

    return this.mapShoppingItem(createdEntry);
  }

  async updateShoppingListItem(
    itemId: string,
    updates: UpdateShoppingListItemInput,
  ): Promise<ShoppingListItem> {
    try {
      const tandoorUpdates: Record<string, unknown> = {};

      if (updates.name !== undefined) {
        tandoorUpdates.food = { name: updates.name };
      }
      if (updates.checked !== undefined) {
        tandoorUpdates.checked = updates.checked;
      }
      if (updates.quantity !== undefined) {
        tandoorUpdates.amount = updates.quantity.toString();
      }
      if (updates.unit !== undefined) {
        tandoorUpdates.unit = updates.unit?.trim()
          ? { name: updates.unit.trim() }
          : null;
      }
      if (updates.order !== undefined) {
        tandoorUpdates.order = updates.order;
      }

      const updatedEntry = await $fetch<TandoorShoppingListEntry>(
        `/api/integrations/tandoor/shopping-list-entry/${itemId}/`,
        {
          method: "PATCH",
          query: { integrationId: this.integrationId },
          body: tandoorUpdates,
        },
      );

      return this.mapShoppingItem(updatedEntry);
    }
    catch (error) {
      consola.error(
        `Tandoor Shopping Lists: Error updating item ${itemId}:`,
        error,
      );
      throw new Error(
        `Failed to update item: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
    }
  }

  async toggleItem(
    itemId: string,
    checked: boolean,
  ): Promise<ShoppingListItem> {
    return this.updateShoppingListItem(itemId, { checked });
  }
}

export function createTandoorService(
  integrationId: string,
  apiKey: string,
  baseUrl: string,
  types: string[] = [],
): TandoorService {
  return new TandoorService(integrationId, apiKey, baseUrl, types);
}

export function getTandoorFieldsForItem(
  item: { unit?: unknown } | null | undefined,
  allFields: { key: string }[],
): { key: string }[] {
  if (!item || item.unit === null || item.unit === undefined) {
    return allFields.filter(field => field.key !== "unit");
  }
  return allFields;
}
