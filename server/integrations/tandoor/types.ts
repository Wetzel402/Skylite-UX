export type TandoorShoppingListEntry = {
  id: number;
  list_recipe: number | null;
  food: {
    id: number;
    name: string;
    plural_name: string;
  };
  unit: {
    id: number;
    name: string;
    plural_name: string;
  } | null;
  amount: number;
  order: number;
  checked: boolean;
};

export type TandoorPaginated<T> = {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
};

export type TandoorMealType = {
  id: number;
  name: string;
  order: number;
  time?: string | null;
  color?: string | null;
};

export type TandoorRecipeOverview = {
  id: number;
  name: string;
  description: string | null;
  image: string | null;
  servings: number | null;
  servings_text: string | null;
  working_time: number | null;
  waiting_time: number | null;
};

export type TandoorIngredient = {
  id: number;
  food: { id: number; name: string; plural_name: string | null } | null;
  unit: { id: number; name: string; plural_name: string | null } | null;
  amount: number | string | null;
  note: string | null;
  original_text: string | null;
  is_header: boolean;
  no_amount: boolean;
  order: number;
};

type TandoorStep = {
  id: number;
  name: string | null;
  instruction: string | null;
  ingredients: TandoorIngredient[];
  order: number;
};

export type TandoorRecipe = TandoorRecipeOverview & {
  steps: TandoorStep[];
};

export type TandoorMealPlan = {
  id: number;
  title: string;
  recipe: TandoorRecipeOverview | null;
  servings: number | string;
  note: string;
  from_date: string;
  to_date: string;
  meal_type: TandoorMealType;
};

export type TandoorMealPlanInput = {
  title: string;
  recipe: { id: number; name: string } | null;
  servings: number;
  note: string;
  from_date: string;
  to_date: string;
  meal_type: { id: number; name: string };
};
