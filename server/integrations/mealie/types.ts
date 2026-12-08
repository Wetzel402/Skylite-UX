export type MealieShoppingList = {
  id: string;
  name: string;
  extras: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  groupId: string;
  userId: string;
  householdId: string;
  listItems: MealieShoppingListItem[];
  labelSettings: MealieLabelSetting[];
  recipeReferences: MealieRecipeReference[];
};

export type MealieShoppingListItem = {
  id: string | null;
  quantity: number;
  unit: MealieUnit | null;
  food: MealieFood | null;
  note: string;
  isFood: boolean;
  disableAmount: boolean;
  display: string;
  shoppingListId: string;
  checked: boolean;
  position: number;
  foodId: string | null;
  labelId: string | null;
  unitId: string | null;
  extras: Record<string, unknown>;
  groupId: string;
  householdId: string;
  label: MealieLabel | null;
  recipeReferences: MealieRecipeReference[];
  createdAt: string;
  updatedAt: string;
};

export type MealieShoppingListItemsCollection = {
  createdItems: MealieShoppingListItem[];
  updatedItems: MealieShoppingListItem[];
  deletedItems: MealieShoppingListItem[];
};

export type MealieUnit = {
  id: string;
  name: string;
  pluralName: string;
  description: string;
  extras: Record<string, unknown>;
  fraction: boolean;
  abbreviation: string;
  pluralAbbreviation: string | null;
  useAbbreviation: boolean;
  aliases: string[];
  createdAt: string;
  updatedAt: string;
};

export type MealieFood = {
  id: string;
  name: string;
  pluralName: string | null;
  description: string;
  extras: Record<string, unknown>;
  labelId: string | null;
  aliases: string[];
  householdsWithIngredientFood: MealieHousehold[];
  label: MealieLabel | null;
  createdAt: string;
  updatedAt: string;
};

export type MealieRecipeReference = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image: string | null;
  recipeYield: number | string | null;
  totalTime: string | null;
  prepTime: string | null;
  cookTime: string | null;
  performTime: string | null;
  totalTimeSeconds?: number | null;
  prepTimeSeconds?: number | null;
  performTimeSeconds?: number | null;
  rating: number | null;
  orgURL: string | null;
  dateAdded: string;
  dateUpdated: string;
  createdAt: string;
  updatedAt: string;
};

type MealieHousehold = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

type MealieLabel = {
  name: string;
  color: string;
  groupId: string;
  id: string;
};

type MealieLabelSetting = {
  shoppingListId: string;
  labelId: string;
  position: number;
  id: string;
  label: MealieLabel;
};

export type PaginatedResponse<T> = {
  page: number;
  per_page: number;
  total: number;
  total_pages: number;
  items: T[];
  next: string | null;
  previous: string | null;
};

type MealieEntryType = "breakfast" | "lunch" | "dinner" | "side" | "snack" | "drink" | "dessert";

export type MealieMealPlanEntry = {
  id: number;
  date: string;
  entryType: MealieEntryType;
  title: string;
  text: string;
  recipeId: string | null;
  groupId: string;
  userId: string;
  householdId?: string;
  recipe: MealieRecipeReference | null;
};

export type MealieMealPlanInput = {
  date: string;
  entryType: MealieEntryType;
  title: string;
  text: string;
  recipeId: string | null;
};

export type MealieRecipeIngredient = {
  quantity: number | null;
  unit: MealieUnit | null;
  food: MealieFood | null;
  note: string | null;
  display: string | null;
  title: string | null;
  originalText: string | null;
  referenceId: string;
};

type MealieRecipeInstruction = {
  id: string | null;
  title: string | null;
  summary?: string | null;
  text: string;
};

export type MealieRecipe = MealieRecipeReference & {
  recipeServings?: number | null;
  recipeYieldQuantity?: number | null;
  recipeIngredient: MealieRecipeIngredient[];
  recipeInstructions: MealieRecipeInstruction[] | null;
};
