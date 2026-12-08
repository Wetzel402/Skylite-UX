import { consola } from "consola";

import type {
  TandoorMealPlan,
  TandoorMealPlanInput,
  TandoorMealType,
  TandoorPaginated,
  TandoorRecipe,
  TandoorRecipeOverview,
} from "./types";

export class TandoorService {
  private integrationId: string;

  constructor(integrationId: string) {
    this.integrationId = integrationId;
  }

  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const formattedEndpoint = path.startsWith("/") ? path : `/${path}`;
    const separator = formattedEndpoint.includes("?") ? "&" : "?";
    const url = `/api/integrations/tandoor${formattedEndpoint}${separator}integrationId=${this.integrationId}`;

    const headers = {
      "Content-Type": "application/json",
      ...options.headers,
    };

    const response = await fetch(url, {
      ...options,
      headers,
    });

    if (!response.ok) {
      const errorText = await response.text();
      consola.error("Tandoor Client: Response error:", errorText);
      throw new Error(`Tandoor API error: ${response.status} ${response.statusText}`);
    }

    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async getMealTypes(): Promise<TandoorMealType[]> {
    const mealTypes: TandoorMealType[] = [];
    let page = 1;
    let hasNext = false;
    do {
      const response = await this.request<TandoorPaginated<TandoorMealType>>(
        `/meal-type/?page_size=100&page=${page}`,
      );
      if (!response?.results)
        break;
      mealTypes.push(...response.results);
      hasNext = Boolean(response.next);
      page++;
    } while (hasNext);
    return mealTypes;
  }

  async getMealType(id: number): Promise<TandoorMealType> {
    return await this.request<TandoorMealType>(`/meal-type/${id}/`);
  }

  async createMealType(data: { name: string; order: number; time: string }): Promise<TandoorMealType> {
    return await this.request<TandoorMealType>("/meal-type/", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async createMealPlan(data: TandoorMealPlanInput): Promise<TandoorMealPlan> {
    return await this.request<TandoorMealPlan>("/meal-plan/", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async getMealPlan(id: number): Promise<TandoorMealPlan> {
    return await this.request<TandoorMealPlan>(`/meal-plan/${id}/`);
  }

  async updateMealPlan(id: number, data: Partial<TandoorMealPlanInput>): Promise<TandoorMealPlan> {
    return await this.request<TandoorMealPlan>(`/meal-plan/${id}/`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  }

  async deleteMealPlan(id: number): Promise<void> {
    await this.request(`/meal-plan/${id}/`, {
      method: "DELETE",
    });
  }

  async searchRecipes(query: string): Promise<TandoorRecipeOverview[]> {
    const params = new URLSearchParams({ query, page_size: "20" });
    const response = await this.request<TandoorPaginated<TandoorRecipeOverview>>(`/recipe/?${params.toString()}`);
    return response?.results ?? [];
  }

  async getRandomRecipe(): Promise<TandoorRecipeOverview | null> {
    const response = await this.request<TandoorPaginated<TandoorRecipeOverview>>("/recipe/?random=true&page_size=1");
    return response?.results?.[0] ?? null;
  }

  async getRecipe(id: number): Promise<TandoorRecipe> {
    return await this.request<TandoorRecipe>(`/recipe/${id}/`);
  }

  async addRecipeToShopping(recipeId: number, ingredientIds?: number[], servings?: number): Promise<void> {
    await this.request(`/recipe/${recipeId}/shopping/`, {
      method: "PUT",
      body: JSON.stringify({
        ...(ingredientIds ? { ingredients: ingredientIds } : {}),
        ...(servings ? { servings } : {}),
      }),
    });
  }
}
