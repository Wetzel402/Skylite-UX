import type { JsonObject } from "type-fest";

import { formatDuration } from "date-fns";

import type {
  MealieFood,
  MealieMealPlanEntry,
  MealieMealPlanInput,
  MealieRecipe,
  MealieRecipeReference,
  MealieShoppingList,
  MealieShoppingListItem,
  MealieShoppingListItemsCollection,
  MealieUnit,
  PaginatedResponse,
} from "./types";

const ISO_DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;
const MINUTES_PER_DAY = 24 * 60;

function formatSeconds(seconds: number): string | null {
  const rounded = Math.round(seconds / 60);
  if (!Number.isFinite(rounded) || rounded <= 0)
    return null;
  const days = Math.floor(rounded / MINUTES_PER_DAY);
  const hours = Math.floor((rounded % MINUTES_PER_DAY) / 60);
  const minutes = rounded % 60;
  return formatDuration(
    { days, hours, minutes },
    { format: ["days", "hours", "minutes"] },
  ) || null;
}

export function formatMealieDuration(seconds?: number | null, text?: string | null): string | null {
  if (typeof seconds === "number" && seconds > 0)
    return formatSeconds(seconds);
  const trimmed = text?.trim();
  if (!trimmed)
    return null;
  if (!/^-?P[\dT]/.test(trimmed))
    return trimmed;
  const match = ISO_DURATION.exec(trimmed);
  if (!match)
    return null;
  const [, days, hours, minutes, secs] = match.map(Number);
  return formatSeconds((days || 0) * 86_400 + (hours || 0) * 3_600 + (minutes || 0) * 60 + (secs || 0));
}

export class MealieService {
  private integrationId: string;

  constructor(integrationId: string) {
    this.integrationId = integrationId;
  }

  private async request(path: string, options: RequestInit & { noContent: true }): Promise<void>;
  private async request<T>(path: string, options?: RequestInit & { noContent?: false }): Promise<T>;
  private async request<T>(
    path: string,
    options: RequestInit & { noContent?: boolean } = {},
  ): Promise<T | void> {
    const { noContent, ...fetchOptions } = options;
    const url = `/api/integrations/mealie/${path}${path.includes("?") ? "&" : "?"}integrationId=${this.integrationId}`;
    const headers = {
      "Content-Type": "application/json",
      ...fetchOptions.headers,
    };

    const response = await fetch(url, {
      ...fetchOptions,
      headers,
    });

    if (!response.ok) {
      throw new Error(`Mealie API error: ${response.statusText}`);
    }

    if (noContent)
      return;

    return response.json();
  }

  async getShoppingLists(): Promise<PaginatedResponse<MealieShoppingList>> {
    return await this.request<PaginatedResponse<MealieShoppingList>>("api/households/shopping/lists?perPage=-1");
  }

  async getShoppingList(id: string): Promise<MealieShoppingList> {
    return await this.request<MealieShoppingList>(`api/households/shopping/lists/${id}`);
  }

  async getShoppingListItem(itemId: string): Promise<MealieShoppingListItem> {
    return await this.request<MealieShoppingListItem>(`api/households/shopping/items/${itemId}`);
  }

  async createShoppingListItem(item: Partial<MealieShoppingListItem>): Promise<MealieShoppingListItemsCollection> {
    return await this.request<MealieShoppingListItemsCollection>(`api/households/shopping/items`, {
      method: "POST",
      body: JSON.stringify(item),
    });
  }

  async deleteShoppingListItems(ids: string[]): Promise<{ message: string; error: boolean }> {
    const queryParams = new URLSearchParams();
    ids.forEach(id => queryParams.append("ids", id));
    return await this.request<{ message: string; error: boolean }>(`api/households/shopping/items?${queryParams.toString()}`, {
      method: "DELETE",
    });
  }

  async updateShoppingListItemById(itemId: string, data: Partial<MealieShoppingListItem>): Promise<MealieShoppingListItemsCollection> {
    return await this.request<MealieShoppingListItemsCollection>(`api/households/shopping/items/${itemId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  }

  async searchFoods(search: string): Promise<PaginatedResponse<MealieFood>> {
    const queryParams = new URLSearchParams({ search, perPage: "20", page: "1" });
    return await this.request<PaginatedResponse<MealieFood>>(`api/foods?${queryParams.toString()}`);
  }

  async searchUnits(search: string): Promise<PaginatedResponse<MealieUnit>> {
    const queryParams = new URLSearchParams({ search, perPage: "20", page: "1" });
    return await this.request<PaginatedResponse<MealieUnit>>(`api/units?${queryParams.toString()}`);
  }

  async createMealPlan(data: MealieMealPlanInput): Promise<MealieMealPlanEntry> {
    return await this.request<MealieMealPlanEntry>("api/households/mealplans", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async updateMealPlan(id: number, data: MealieMealPlanInput & Pick<MealieMealPlanEntry, "groupId" | "userId">): Promise<MealieMealPlanEntry> {
    return await this.request<MealieMealPlanEntry>(`api/households/mealplans/${id}`, {
      method: "PUT",
      body: JSON.stringify({ ...data, id }),
    });
  }

  async deleteMealPlan(id: number): Promise<void> {
    await this.request(`api/households/mealplans/${id}`, {
      method: "DELETE",
      noContent: true,
    });
  }

  async searchRecipes(search: string): Promise<PaginatedResponse<MealieRecipeReference>> {
    const queryParams = new URLSearchParams({ search, perPage: "20", page: "1", orderBy: "name", orderDirection: "asc" });
    return await this.request<PaginatedResponse<MealieRecipeReference>>(`api/recipes?${queryParams.toString()}`);
  }

  async getRandomRecipe(): Promise<PaginatedResponse<MealieRecipeReference>> {
    const queryParams = new URLSearchParams({ perPage: "1", page: "1", orderBy: "random", paginationSeed: new Date().toISOString() });
    return await this.request<PaginatedResponse<MealieRecipeReference>>(`api/recipes?${queryParams.toString()}`);
  }

  async getRecipe(slug: string): Promise<MealieRecipe> {
    return await this.request<MealieRecipe>(`api/recipes/${encodeURIComponent(slug)}`);
  }

  async addRecipeToShoppingList(listId: string, recipeId: string, recipeIngredients?: JsonObject[]): Promise<MealieShoppingList> {
    return await this.request<MealieShoppingList>(`api/households/shopping/lists/${listId}/recipe`, {
      method: "POST",
      body: JSON.stringify([
        recipeIngredients
          ? { recipeId, recipeIncrementQuantity: 1, recipeIngredients }
          : { recipeId, recipeIncrementQuantity: 1 },
      ]),
    });
  }
}
