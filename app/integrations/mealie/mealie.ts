import type { JsonObject } from "type-fest";

import { consola } from "consola";

import type {
  ShoppingList,
  ShoppingListItem,
  UpdateShoppingListItemInput,
} from "~/types/database";
import type {
  IntegrationService,
  IntegrationStatus,
  MealPlanEntry,
  MealPlanInput,
  MealRecipe,
  MealRecipeIngredient,
  MealRecipeSummary,
  MealShoppingListOption,
} from "~/types/integrations";

import { getIntegrationCapabilities, getMealSyncWindow } from "~/types/integrations";

import type {
  MealieFood,
  MealieMealPlanEntry,
  MealieRecipe,
  MealieRecipeIngredient,
  MealieRecipeReference,
  MealieShoppingList,
  MealieShoppingListItem,
  MealieShoppingListItemsCollection,
  MealieUnit,
  PaginatedResponse,
} from "../../../server/integrations/mealie/types";

import { formatMealieDuration, MealieService as ServerMealieService } from "../../../server/integrations/mealie";

const CONNECTION_TEST_PATH = "api/users/self";

class MealieService implements IntegrationService {
  private integrationId: string;
  private apiKey: string;
  private baseUrl: string;
  private types: string[];

  private status: IntegrationStatus = {
    isConnected: false,
    lastChecked: new Date(),
  };

  private serverService: ServerMealieService;
  private itemMutationChains = new Map<string, Promise<unknown>>();
  private itemIdRedirects = new Map<string, string>();
  private itemRedirectBarriers = new Map<string, Promise<unknown>>();

  constructor(integrationId: string, apiKey: string, baseUrl: string, types: string[] = []) {
    this.integrationId = integrationId;
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.types = types;
    this.serverService = new ServerMealieService(integrationId);
  }

  private resolveItemId(itemId: string) {
    let current = itemId;
    const seen = new Set<string>();
    while (this.itemIdRedirects.has(current) && !seen.has(current)) {
      seen.add(current);
      current = this.itemIdRedirects.get(current)!;
    }
    return current;
  }

  private async waitForRedirectBarriers(itemId: string) {
    let current = itemId;
    const seen = new Set<string>();
    while (!seen.has(current)) {
      seen.add(current);
      const barrier = this.itemRedirectBarriers.get(current);
      if (barrier)
        await barrier.catch(() => undefined);
      const next = this.itemIdRedirects.get(current);
      if (!next)
        break;
      current = next;
    }
  }

  private redirectItemMutations(fromId: string, toId: string) {
    if (fromId === toId || this.itemIdRedirects.get(fromId) === toId)
      return;
    this.itemIdRedirects.set(fromId, toId);

    const fromChain = this.itemMutationChains.get(fromId);
    const toChain = this.itemMutationChains.get(toId) ?? Promise.resolve();
    this.itemRedirectBarriers.set(fromId, toChain);

    if (!fromChain)
      return;

    const bridged = Promise.all([
      toChain.catch(() => undefined),
      fromChain.catch(() => undefined),
    ]).then(() => undefined);
    this.itemMutationChains.set(toId, bridged);
    bridged.finally(() => {
      if (this.itemMutationChains.get(toId) === bridged)
        this.itemMutationChains.delete(toId);
    }).catch(() => undefined);
  }

  private runItemMutation(
    itemId: string,
    operation: (effectiveId: string) => Promise<ShoppingListItem>,
  ) {
    const queueId = this.resolveItemId(itemId);
    const previous = this.itemMutationChains.get(queueId) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        await this.waitForRedirectBarriers(itemId);
        return operation(this.resolveItemId(itemId));
      });
    this.itemMutationChains.set(queueId, next);
    next.finally(() => {
      if (this.itemMutationChains.get(queueId) === next)
        this.itemMutationChains.delete(queueId);
    }).catch(() => undefined);
    return next;
  }

  private proxyPath(path: string): string {
    return `/api/integrations/mealie/${path}`;
  }

  private mediaUrl(recipeId: string, fileName: string): string {
    return `${this.proxyPath(`api/media/recipes/${recipeId}/images/${fileName}`)}?integrationId=${this.integrationId}`;
  }

  private mapRecipeSummary(recipe: MealieRecipeReference, imageFile = "min-original.webp"): MealRecipeSummary {
    return {
      id: recipe.id,
      slug: recipe.slug,
      name: recipe.name,
      description: recipe.description || null,
      imageUrl: recipe.image ? this.mediaUrl(recipe.id, imageFile) : null,
      totalTime: formatMealieDuration(recipe.totalTimeSeconds, recipe.totalTime),
    };
  }

  private mapMealPlanEntry(entry: MealieMealPlanEntry): MealPlanEntry {
    return {
      id: String(entry.id),
      integrationId: this.integrationId,
      date: entry.date,
      entryType: entry.entryType,
      title: entry.title || entry.recipe?.name || "",
      text: entry.text || "",
      recipe: entry.recipe ? this.mapRecipeSummary(entry.recipe) : null,
      integrationData: { groupId: entry.groupId, userId: entry.userId },
    };
  }

  private formatIngredient(ingredient: MealieRecipeIngredient): string {
    if (ingredient.display?.trim())
      return ingredient.display.trim();
    const parts = [
      ingredient.quantity ? String(ingredient.quantity) : "",
      ingredient.unit?.name ?? "",
      ingredient.food?.name ?? "",
      ingredient.note ?? "",
    ].filter(Boolean);
    return parts.length ? parts.join(" ") : ingredient.originalText ?? "";
  }

  private mapRecipe(recipe: MealieRecipe): MealRecipe {
    const servings = recipe.recipeYield
      ? String(recipe.recipeYield)
      : recipe.recipeServings
        ? String(recipe.recipeServings)
        : null;
    return {
      ...this.mapRecipeSummary(recipe, "original.webp"),
      servings,
      prepTime: formatMealieDuration(recipe.prepTimeSeconds, recipe.prepTime),
      cookTime: formatMealieDuration(recipe.performTimeSeconds, recipe.performTime) ?? formatMealieDuration(null, recipe.cookTime),
      ingredients: (recipe.recipeIngredient ?? []).map((ingredient, index) => ({
        id: ingredient.referenceId || String(index),
        title: ingredient.title || null,
        text: this.formatIngredient(ingredient),
        integrationData: ingredient as unknown as JsonObject,
      })),
      instructions: (recipe.recipeInstructions ?? []).map((step, index) => ({
        id: step.id || String(index),
        title: step.title || null,
        text: step.text,
      })),
    };
  }

  private parseStableDate(
    dateInput: string | Date | undefined,
    fallback?: Date,
  ): Date {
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
      await $fetch(this.proxyPath(CONNECTION_TEST_PATH), {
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
      const baseUrl = this.baseUrl.endsWith("/") ? this.baseUrl.slice(0, -1) : this.baseUrl;
      const response = await fetch(
        `${baseUrl}/${CONNECTION_TEST_PATH}`,
        {
          method: "GET",
          headers: {
            "Authorization": `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
        },
      );

      if (!response.ok) {
        const errorText = await response.text();
        consola.error(
          "Mealie: API error:",
          response.status,
          response.statusText,
          errorText,
        );
        this.status = {
          isConnected: false,
          lastChecked: this.getCurrentDate(),
          error: `API error: ${response.status} ${response.statusText}`,
        };
        return false;
      }

      await response.json();

      this.status = {
        isConnected: true,
        lastChecked: this.getCurrentDate(),
      };

      return true;
    }
    catch (error) {
      consola.error("Mealie: Connection test error:", error);
      this.status = {
        isConnected: false,
        lastChecked: new Date(),
        error: error instanceof Error ? error.message : "Unknown error",
      };
      return false;
    }
  }

  async getCapabilities(): Promise<string[]> {
    return getIntegrationCapabilities("mealie", this.types);
  }

  async getMealPlans(startDate?: string, endDate?: string): Promise<MealPlanEntry[]> {
    const syncWindow = getMealSyncWindow();
    const response = await $fetch<PaginatedResponse<MealieMealPlanEntry>>(
      this.proxyPath("api/households/mealplans"),
      {
        query: {
          integrationId: this.integrationId,
          start_date: startDate ?? syncWindow.start,
          end_date: endDate ?? syncWindow.end,
          perPage: -1,
        },
      },
    );

    if (!response || !Array.isArray(response.items)) {
      consola.warn("Mealie Meal Plans: Service returned invalid response:", response);
      return [];
    }

    return response.items.map(entry => this.mapMealPlanEntry(entry));
  }

  async createMealPlan(input: MealPlanInput): Promise<MealPlanEntry> {
    const created = await this.serverService.createMealPlan(input);
    return this.mapMealPlanEntry(created);
  }

  async updateMealPlan(entry: MealPlanEntry, input: MealPlanInput): Promise<MealPlanEntry> {
    const groupId = entry.integrationData?.groupId;
    const userId = entry.integrationData?.userId;
    if (typeof groupId !== "string" || typeof userId !== "string")
      throw new Error(`No Mealie ownership data for meal plan entry ${entry.id}`);
    const updated = await this.serverService.updateMealPlan(Number(entry.id), {
      ...input,
      groupId,
      userId,
    });
    return this.mapMealPlanEntry(updated);
  }

  async deleteMealPlan(id: string): Promise<void> {
    await this.serverService.deleteMealPlan(Number(id));
  }

  async searchRecipes(query: string): Promise<MealRecipeSummary[]> {
    const response = await this.serverService.searchRecipes(query);
    return (response.items ?? []).map(recipe => this.mapRecipeSummary(recipe));
  }

  async getRandomRecipe(): Promise<MealRecipeSummary | null> {
    const response = await this.serverService.getRandomRecipe();
    const recipe = response.items?.[0];
    return recipe ? this.mapRecipeSummary(recipe) : null;
  }

  async getRecipe(slug: string): Promise<MealRecipe> {
    return this.mapRecipe(await this.serverService.getRecipe(slug));
  }

  async getShoppingListOptions(): Promise<MealShoppingListOption[]> {
    const response = await $fetch<PaginatedResponse<MealieShoppingList>>(
      this.proxyPath("api/households/shopping/lists"),
      { query: { integrationId: this.integrationId, perPage: -1 } },
    );
    return (response.items ?? []).map(list => ({ id: list.id, name: list.name }));
  }

  async addRecipeToShoppingList(listId: string, recipeId: string, ingredients?: MealRecipeIngredient[]): Promise<void> {
    await this.serverService.addRecipeToShoppingList(
      listId,
      recipeId,
      ingredients?.flatMap(ingredient => ingredient.integrationData ? [ingredient.integrationData] : []),
    );
  }

  async getShoppingLists(): Promise<ShoppingList[]> {
    try {
      const response = await $fetch<PaginatedResponse<MealieShoppingList>>(
        this.proxyPath("api/households/shopping/lists"),
        { query: { integrationId: this.integrationId, perPage: -1 } },
      );

      if (!Array.isArray(response?.items)) {
        consola.warn(
          "Mealie Shopping Lists: Service returned invalid response:",
          response,
        );
        return [];
      }

      const shoppingLists: ShoppingList[] = [];

      for (const mealieList of response.items) {
        try {
          shoppingLists.push(
            this.mapShoppingList(await $fetch<MealieShoppingList>(
              this.proxyPath(`api/households/shopping/lists/${mealieList.id}`),
              { query: { integrationId: this.integrationId } },
            )),
          );
        }
        catch (listError) {
          consola.error(
            `Mealie Shopping Lists: Error fetching list ${mealieList.id}:`,
            listError,
          );
        }
      }

      return shoppingLists;
    }
    catch (error) {
      consola.error(
        "Mealie Shopping Lists: Error fetching shopping lists:",
        error,
      );
      throw error;
    }
  }

  async getShoppingList(id: string): Promise<ShoppingList> {
    return this.mapShoppingList(await $fetch<MealieShoppingList>(
      this.proxyPath(`api/households/shopping/lists/${id}`),
      { query: { integrationId: this.integrationId } },
    ));
  }

  private mapNonFoodNotes(mealieItem: MealieShoppingListItem) {
    const extras = mealieItem.extras;
    if (extras && Object.prototype.hasOwnProperty.call(extras, "skyliteNotes")) {
      const skyliteNotes = extras.skyliteNotes;
      return typeof skyliteNotes === "string" ? skyliteNotes : null;
    }
    return mealieItem.note;
  }

  private mapShoppingItem(mealieItem: MealieShoppingListItem): ShoppingListItem {
    return {
      id: mealieItem.id || "",
      name:
        mealieItem.food?.name
        || mealieItem.note
        || mealieItem.display
        || "Unknown",
      checked: mealieItem.checked,
      order: mealieItem.position,
      notes: mealieItem.food
        ? mealieItem.note
        : this.mapNonFoodNotes(mealieItem),
      quantity: mealieItem.quantity,
      unit: mealieItem.unit?.name || null,
      label: mealieItem.label?.name || null,
      food: mealieItem.food?.name || null,
      integrationData: mealieItem as unknown as JsonObject,
    };
  }

  private async resolveUpdatedShoppingItem(
    collection: MealieShoppingListItemsCollection,
    requestedItemId: string,
  ): Promise<MealieShoppingListItem> {
    const updatedItems = collection.updatedItems ?? [];
    const createdItems = collection.createdItems ?? [];
    const deletedItems = collection.deletedItems ?? [];

    const matchingUpdated = updatedItems.find(item => item.id === requestedItemId);
    if (matchingUpdated)
      return matchingUpdated;

    const matchingCreated = createdItems.find(item => item.id === requestedItemId);
    if (matchingCreated)
      return matchingCreated;

    const wasMerged = deletedItems.some(item => item.id === requestedItemId);
    const survivor = updatedItems[0] ?? createdItems[0];

    if (wasMerged && survivor) {
      const survivorId = survivor.id;
      if (survivorId) {
        try {
          return await this.serverService.getShoppingListItem(survivorId);
        }
        catch (error) {
          consola.warn(
            `Mealie Shopping Lists: Failed to reload merged item ${survivorId}; using collection survivor`,
            error,
          );
        }
      }
      return survivor;
    }

    if (survivor)
      return survivor;

    throw new Error(`Mealie did not return an updated item for ${requestedItemId}`);
  }

  private mapShoppingList(mealieList: MealieShoppingList): ShoppingList {
    return {
      id: mealieList.id,
      name: mealieList.name,
      order: 0,
      createdAt: this.parseStableDate(mealieList.createdAt),
      updatedAt: this.parseStableDate(mealieList.updatedAt),
      items: (mealieList.listItems ?? []).map(mealieItem => this.mapShoppingItem(mealieItem)),
      _count: {
        items: mealieList.listItems?.length ?? 0,
      },
    };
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
    const note = item.name || item.notes || "";
    const extras = item.name && item.notes && item.notes !== item.name
      ? { skyliteNotes: item.notes }
      : {};
    const mealieItem = {
      quantity: item.quantity || 0,
      unit: null,
      food: null,
      note,
      isFood: false,
      disableAmount: true,
      display: item.quantity > 1 ? `${item.quantity} ${note}` : note,
      shoppingListId: listId,
      checked: false,
      position: 0,
      foodId: null,
      labelId: null,
      unitId: null,
      extras,
      id: null,
      recipeReferences: [],
    };

    const apiResponse
      = await this.serverService.createShoppingListItem(mealieItem);
    const affectedItem
      = apiResponse.createdItems?.[0] ?? apiResponse.updatedItems?.[0];

    if (!affectedItem) {
      throw new Error("Mealie did not return a created or updated item");
    }

    const mapped = this.mapShoppingItem(affectedItem);
    return {
      ...mapped,
      quantity: mapped.quantity ?? item.quantity ?? 0,
    };
  }

  private matchesUnit(unit: MealieUnit, name: string) {
    const normalized = name.toLowerCase();
    return [unit.name, unit.pluralName, unit.abbreviation, unit.pluralAbbreviation]
      .filter((value): value is string => Boolean(value))
      .some(value => value.toLowerCase() === normalized);
  }

  private matchesFood(food: MealieFood, name: string) {
    const normalized = name.toLowerCase();
    if ([food.name, food.pluralName]
      .filter((value): value is string => Boolean(value))
      .some(value => value.toLowerCase() === normalized)) {
      return true;
    }
    return (food.aliases ?? []).some(alias => alias.toLowerCase() === normalized);
  }

  private async resolveUnitId(unitName: string, original: MealieShoppingListItem) {
    const trimmed = unitName.trim();
    if (!trimmed)
      return null;
    if (original.unit && this.matchesUnit(original.unit, trimmed))
      return original.unitId ?? original.unit.id;
    const { items } = await this.serverService.searchUnits(trimmed);
    const match = items.find(unit => this.matchesUnit(unit, trimmed));
    if (!match)
      throw new Error(`Unknown Mealie unit "${trimmed}"`);
    return match.id;
  }

  private async resolveFoodId(foodName: string, original: MealieShoppingListItem) {
    const trimmed = foodName.trim();
    if (!trimmed)
      return null;
    if (original.food && this.matchesFood(original.food, trimmed))
      return original.foodId ?? original.food.id;
    const { items } = await this.serverService.searchFoods(trimmed);
    const match = items.find(food => this.matchesFood(food, trimmed));
    if (!match)
      throw new Error(`Unknown Mealie food "${trimmed}"`);
    return match.id;
  }

  async updateShoppingListItem(
    itemId: string,
    updates: UpdateShoppingListItemInput,
  ): Promise<ShoppingListItem> {
    return this.runItemMutation(itemId, async (effectiveId) => {
      try {
        const originalData = await this.serverService.getShoppingListItem(effectiveId);

        const mealieUpdates: Record<string, unknown> = {};
        const isFood = isMealieFoodItem(originalData);
        const existingExtras = originalData.extras && typeof originalData.extras === "object"
          ? { ...originalData.extras }
          : {};

        if (updates.quantity !== undefined) {
          mealieUpdates.quantity = updates.quantity;
        }

        if (isFood) {
          if (updates.notes !== undefined)
            mealieUpdates.note = updates.notes;

          if (updates.unit !== undefined) {
            mealieUpdates.unitId = await this.resolveUnitId(updates.unit ?? "", originalData);
            mealieUpdates.unit = null;
          }

          if (updates.food !== undefined) {
            const trimmedFood = (updates.food ?? "").trim();
            if (trimmedFood) {
              mealieUpdates.foodId = await this.resolveFoodId(trimmedFood, originalData);
              mealieUpdates.food = null;
            }
            else if (!originalData.foodId && !originalData.food) {
              mealieUpdates.foodId = null;
              mealieUpdates.food = null;
            }
          }
        }
        else {
          if (updates.name !== undefined)
            mealieUpdates.note = updates.name;

          if (updates.notes !== undefined) {
            const itemName = updates.name !== undefined
              ? updates.name
              : originalData.note;
            if (updates.notes !== itemName) {
              mealieUpdates.extras = { ...existingExtras, skyliteNotes: updates.notes };
            }
            else {
              const nextExtras = { ...existingExtras };
              delete nextExtras.skyliteNotes;
              mealieUpdates.extras = nextExtras;
            }
          }
        }

        if (updates.checked !== undefined) {
          mealieUpdates.checked = updates.checked;
        }

        if (updates.order !== undefined) {
          mealieUpdates.position = updates.order;
        }

        const apiResponse = await this.serverService.updateShoppingListItemById(
          effectiveId,
          {
            ...originalData,
            ...mealieUpdates,
          },
        );
        const updatedItem = await this.resolveUpdatedShoppingItem(apiResponse, effectiveId);
        const survivorId = updatedItem.id;
        if (survivorId && survivorId !== effectiveId)
          this.redirectItemMutations(effectiveId, survivorId);
        if (survivorId && survivorId !== itemId)
          this.redirectItemMutations(itemId, survivorId);
        return this.mapShoppingItem(updatedItem);
      }
      catch (error) {
        consola.error(
          `Mealie Shopping Lists: Error updating item ${effectiveId}:`,
          error,
        );
        throw new Error(
          `Failed to update item: ${error instanceof Error ? error.message : "Unknown error"}`,
        );
      }
    });
  }

  async toggleItem(
    itemId: string,
    checked: boolean,
  ): Promise<ShoppingListItem> {
    return this.updateShoppingListItem(itemId, { checked });
  }

  reconcileCachedLists(
    lists: ShoppingList[],
    requestedItemId: string,
    result: ShoppingListItem,
  ): ShoppingList[] {
    return lists.map((list) => {
      const items = list.items;
      if (!items?.length)
        return list;

      const requestedIndex = items.findIndex(item => item.id === requestedItemId);
      const resultIndex = items.findIndex(item => item.id === result.id);
      if (requestedIndex < 0 && resultIndex < 0)
        return list;

      if (requestedItemId === result.id) {
        const nextItems = [...items];
        const index = requestedIndex >= 0 ? requestedIndex : resultIndex;
        const current = nextItems[index];
        if (current)
          nextItems[index] = { ...current, ...result };
        return {
          ...list,
          items: nextItems,
          _count: {
            ...list._count,
            items: nextItems.length,
          },
        };
      }

      const nextItems = items.filter(item => item.id !== requestedItemId);
      const survivorIndex = nextItems.findIndex(item => item.id === result.id);
      if (survivorIndex >= 0) {
        const current = nextItems[survivorIndex];
        if (current)
          nextItems[survivorIndex] = { ...current, ...result };
      }
      else {
        const insertAt = requestedIndex >= 0
          ? Math.min(requestedIndex, nextItems.length)
          : nextItems.length;
        nextItems.splice(insertAt, 0, result);
      }

      return {
        ...list,
        items: nextItems,
        _count: {
          ...list._count,
          items: nextItems.length,
        },
      };
    });
  }

  async deleteShoppingListItems(ids: string[]) {
    return await this.serverService.deleteShoppingListItems(ids);
  }
}

export function createMealieService(
  integrationId: string,
  apiKey: string,
  baseUrl: string,
  types: string[] = [],
): MealieService {
  return new MealieService(integrationId, apiKey, baseUrl, types);
}

export function isMealieFoodItem(
  item: { isFood?: boolean | null; foodId?: string | null; food?: unknown } | null | undefined,
): boolean {
  if (!item)
    return false;
  if (item.isFood !== null && item.isFood !== undefined)
    return Boolean(item.isFood);
  return Boolean(item.foodId || item.food);
}

export function getMealieFieldsForItem(
  item: { integrationData?: { isFood?: boolean | null; foodId?: string | null; food?: unknown } } | null | undefined,
  allFields: { key: string }[],
): { key: string }[] {
  if (isMealieFoodItem(item?.integrationData)) {
    return allFields.filter(field =>
      ["notes", "quantity", "unit", "food"].includes(field.key),
    );
  }

  return allFields.filter(field =>
    ["notes", "quantity"].includes(field.key),
  );
}
