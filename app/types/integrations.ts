import type { JsonObject } from "type-fest";

import { CalendarDate, fromDate } from "@internationalized/date";
import consola from "consola";
import { formatDuration, intervalToDuration } from "date-fns";

import type { CalendarEvent } from "~/types/calendar";
import type {
  CreateShoppingListItemInput,
  CreateTodoInput,
  Integration,
  ShoppingList,
  ShoppingListItem,
  ShoppingListWithItemsAndCount,
  Todo,
  TodoWithUser,
  UpdateShoppingListItemInput,
  UpdateTodoInput,
} from "~/types/database";
import type { DialogField, IntegrationSettingsField } from "~/types/ui";

import {
  getServiceFactories,
  integrationConfigs,
} from "~/integrations/integrationConfig";
import { getBrowserTimezone } from "~/types/global";
import { isValidTimezone } from "~/types/ui";

export type IntegrationService = {
  initialize: () => Promise<void>;
  validate: () => Promise<boolean>;
  getStatus: () => Promise<IntegrationStatus>;

  testConnection?: () => Promise<boolean>;
  getCapabilities?: () => Promise<string[]>;
};

export type IntegrationStatus = {
  isConnected: boolean;
  lastChecked: Date;
  error?: string;
};

export type CalendarIntegrationService = IntegrationService & {
  getEvents: () => Promise<CalendarEvent[]>;
  updateEvent?: (
    eventId: string,
    eventData: Partial<CalendarEvent>,
  ) => Promise<CalendarEvent>;
  getEvent?: (eventId: string, calendarId?: string) => Promise<CalendarEvent>;
  deleteEvent?: (eventId: string, calendarId?: string) => Promise<void>;
  addEvent?: (
    calendarId: string,
    eventData: Partial<CalendarEvent>,
  ) => Promise<CalendarEvent>;
  getAvailableCalendars?: () => Promise<CalendarListItem[]>;
};

export type ShoppingIntegrationService = IntegrationService & {
  getShoppingLists: () => Promise<ShoppingListWithItemsAndCount[]>;
};

export type TodoIntegrationService = IntegrationService & {
  getTodos: () => Promise<TodoWithUser[]>;
};

export type UserWithColor = {
  id: string;
  name: string;
  color: string | null;
};

export const integrationTypes = {
  calendar: { label: "Calendar", icon: "i-lucide-calendar-days" },
  shopping: { label: "Shopping Lists", icon: "i-lucide-shopping-cart" },
  meal: { label: "Meal Planning", icon: "i-lucide-utensils" },
  todo: { label: "To-Do Lists", icon: "i-lucide-list-todo" },
} as const;

type IntegrationType = keyof typeof integrationTypes;

type IntegrationTypeConfig = {
  type: IntegrationType;
  syncInterval: number;
  capabilities: string[];
};

export type IntegrationConfig = {
  service: string;
  label: string;
  defaultName?: string;
  types: IntegrationTypeConfig[];
  settingsFields: IntegrationSettingsField[];
  icon: string;
  dialogFields: DialogField[];
  setupDialog?: IntegrationSetupDialog;
  setupDialogLabel?: string;
  startOAuth?: (integrationId: string, settings: JsonObject) => Promise<void>;
};

export type IntegrationSetupDialog = "calendarSelect" | "shiftsConfig";

export type ShiftRotationItem = {
  id: string;
  name: string;
  cycleDays: number;
  color: string | null;
  order: number;
  _count?: { slots: number; assignments: number };
};

export type ShiftAssignmentItem = {
  id: string;
  userId: string | null;
  shiftRotationId: string;
  startDate: string;
  endDate: string | null;
  user: { id: string; name: string; avatar: string | null; color: string | null } | null;
  shiftRotation: { id: string; name: string; cycleDays: number; color: string | null };
};

export const MEAL_ENTRY_TYPES = ["breakfast", "lunch", "dinner", "side", "snack", "drink", "dessert"] as const;

export type MealEntryType = typeof MEAL_ENTRY_TYPES[number];

export type MealRecipeSummary = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  totalTime: string | null;
};

export type MealPlanEntry = {
  id: string;
  integrationId: string;
  date: string;
  entryType: MealEntryType;
  title: string;
  text: string;
  recipe: MealRecipeSummary | null;
  integrationData?: JsonObject;
};

export type MealPlanInput = {
  date: string;
  entryType: MealEntryType;
  title: string;
  text: string;
  recipeId: string | null;
};

type MealRecipeStep = {
  id: string;
  title: string | null;
  text: string;
};

export type MealRecipeIngredient = MealRecipeStep & {
  integrationData?: JsonObject;
};

export type MealRecipe = MealRecipeSummary & {
  servings: string | null;
  prepTime: string | null;
  cookTime: string | null;
  ingredients: MealRecipeIngredient[];
  instructions: MealRecipeStep[];
};

export type MealShoppingListOption = {
  id: string;
  name: string;
};

export type ICalSettings = {
  eventColor?: string;
  user?: string[];
  useUserColors?: boolean;
};

export type CalendarListItem = {
  id: string;
  summary: string;
  backgroundColor?: string;
  accessRole?: "read" | "write";
  primary?: boolean;
};

export type CalendarConfig = {
  id: string;
  name: string;
  enabled: boolean;
  user?: string[];
  eventColor?: string;
  useUserColors?: boolean;
  accessRole?: "read" | "write";
};

export type ShoppingIntegrationCapabilities = {
  getShoppingLists: () => Promise<ShoppingListWithItemsAndCount[]>;
  addItemToList?: (
    listId: string,
    item: CreateShoppingListItemInput,
  ) => Promise<ShoppingListItem>;
  updateShoppingListItem?: (
    itemId: string,
    updates: UpdateShoppingListItemInput,
  ) => Promise<ShoppingListItem>;
  toggleItem?: (itemId: string, checked: boolean) => Promise<ShoppingListItem | void>;
  deleteShoppingListItems?: (ids: string[]) => Promise<void>;
  reconcileCachedLists?: (
    lists: ShoppingList[],
    requestedItemId: string,
    result: ShoppingListItem,
  ) => ShoppingList[];
};

export type TodoIntegrationCapabilities = {
  getTodos: () => Promise<TodoWithUser[]>;
  addTodo?: (todo: CreateTodoInput) => Promise<Todo>;
  updateTodo?: (todoId: string, updates: UpdateTodoInput) => Promise<Todo>;
  deleteTodo?: (todoId: string) => Promise<void>;
};

export type CalendarIntegrationCapabilities = {
  getEvents: () => Promise<CalendarEvent[]>;
  addEvent?: (event: Omit<CalendarEvent, "id">) => Promise<CalendarEvent>;
  updateEvent?: (
    eventId: string,
    updates: Partial<CalendarEvent>,
  ) => Promise<CalendarEvent>;
  deleteEvent?: (eventId: string) => Promise<void>;
};

export type MealIntegrationCapabilities = {
  getMealPlans: (startDate?: string, endDate?: string) => Promise<MealPlanEntry[]>;
  createMealPlan?: (input: MealPlanInput) => Promise<MealPlanEntry>;
  updateMealPlan?: (entry: MealPlanEntry, input: MealPlanInput) => Promise<MealPlanEntry>;
  deleteMealPlan?: (id: string) => Promise<void>;
  searchRecipes?: (query: string) => Promise<MealRecipeSummary[]>;
  getRandomRecipe?: () => Promise<MealRecipeSummary | null>;
  getRecipe?: (slug: string) => Promise<MealRecipe>;
  getShoppingListOptions?: () => Promise<MealShoppingListOption[]>;
  addRecipeToShoppingList?: (listId: string, recipeId: string, ingredients?: MealRecipeIngredient[]) => Promise<void>;
};

export type TypedIntegrationCapabilities
  = | ShoppingIntegrationCapabilities
    | TodoIntegrationCapabilities
    | CalendarIntegrationCapabilities
    | MealIntegrationCapabilities;

export type MealIntegrationService = IntegrationService & MealIntegrationCapabilities;

export const integrationRegistry = new Map<string, IntegrationConfig>();

export const OAUTH_ERROR_MESSAGES = {
  access_denied: "Authorization was cancelled or denied.",
  state_mismatch: "The sign-in session expired or did not match. Please try connecting again.",
  invalid_request: "The authorization response was incomplete. Please try connecting again.",
  integration_not_found: "This integration no longer exists.",
  missing_credentials: "Client ID or client secret is missing. Edit the integration and try again.",
  credentials_changed: "The OAuth client credentials changed during sign-in. Please try connecting again.",
  attempt_superseded: "A newer sign-in replaced this authorization. Please try connecting again.",
  token_exchange_failed: "Could not complete sign-in. Check the client ID and secret, then try again.",
  no_refresh_token: "The provider did not grant offline access. Please try connecting again.",
  authorization_failed: "Authorization failed. Please try connecting again.",
} as const;

export type OAuthErrorCode = keyof typeof OAUTH_ERROR_MESSAGES;

const PENDING_OAUTH_INTEGRATION_KEY = "skylite.pendingOAuthIntegrationId";

let isInitialized = false;

function isIntegrationType(type: string): type is IntegrationType {
  return Object.hasOwn(integrationTypes, type);
}

function resolveFieldValue(
  values: Record<string, unknown>,
  key: string,
): unknown {
  const top = values[key];
  if (top !== undefined && top !== null && top !== "")
    return top;
  const settings = values.settings;
  if (settings && typeof settings === "object" && !Array.isArray(settings)) {
    const nested = (settings as Record<string, unknown>)[key];
    if (nested !== undefined && nested !== null && nested !== "")
      return nested;
  }
  return undefined;
}

export function bootstrapIntegrationRegistry() {
  if (!isInitialized) {
    for (const config of integrationConfigs)
      registerIntegration(config);
    isInitialized = true;
  }
}

function ensureInitialized() {
  bootstrapIntegrationRegistry();
}

export function registerIntegration(config: IntegrationConfig) {
  integrationRegistry.set(config.service, config);
}

export function getIntegrationTypeLabel(type: string): string {
  return isIntegrationType(type)
    ? integrationTypes[type].label
    : type.charAt(0).toUpperCase() + type.slice(1);
}

export function getIntegrationTypeIcon(type: string): string {
  return isIntegrationType(type) ? integrationTypes[type].icon : "i-lucide-plug";
}

export function getIntegrationCapabilities(
  configOrService: IntegrationConfig | string | undefined,
  types?: readonly string[],
): string[] {
  const config = typeof configOrService === "string"
    ? integrationRegistry.get(configOrService)
    : configOrService;
  if (!config)
    return [];
  return [...new Set(
    config.types
      .filter(typeConfig => !types || types.includes(typeConfig.type))
      .flatMap(typeConfig => typeConfig.capabilities),
  )];
}

export function isValidIntegrationTypes(config: IntegrationConfig, types: unknown): types is string[] {
  return Array.isArray(types)
    && types.length > 0
    && types.every(type => config.types.some(typeConfig => typeConfig.type === type));
}

export function getMissingRequiredFields(
  config: IntegrationConfig,
  values: Record<string, unknown>,
): string[] {
  return config.settingsFields
    .filter(field => field.required)
    .filter(field => resolveFieldValue(values, field.key) === undefined)
    .map(field => field.label);
}

export function formatIntegrationLabel(integration: Pick<Integration, "id" | "name">): string {
  return `${integration.name} (${integration.id})`;
}

export function integrationNeedsReauth(integration?: { settings: unknown } | null): boolean {
  const settings = integration?.settings;
  return typeof settings === "object" && settings !== null && "needsReauth" in settings && Boolean(settings.needsReauth);
}

export function isOAuthErrorCode(code: unknown): code is OAuthErrorCode {
  return typeof code === "string" && Object.hasOwn(OAUTH_ERROR_MESSAGES, code);
}

export function getOAuthErrorMessage(code: unknown): string {
  return OAUTH_ERROR_MESSAGES[isOAuthErrorCode(code) ? code : "authorization_failed"];
}

export function readPendingOAuthIntegrationId() {
  if (!import.meta.client)
    return null;
  try {
    return sessionStorage.getItem(PENDING_OAUTH_INTEGRATION_KEY);
  }
  catch {
    return null;
  }
}

export function writePendingOAuthIntegrationId(id: string) {
  if (!import.meta.client)
    return;
  try {
    sessionStorage.setItem(PENDING_OAUTH_INTEGRATION_KEY, id);
  }
  catch {
  }
}

export function clearPendingOAuthIntegrationId() {
  if (!import.meta.client)
    return;
  try {
    sessionStorage.removeItem(PENDING_OAUTH_INTEGRATION_KEY);
  }
  catch {
  }
}

export function getIntegrationIcon(integration: Pick<Integration, "icon" | "service">): string | null {
  return integration.icon || integrationRegistry.get(integration.service)?.icon || null;
}

export function isIconName(icon: string | null | undefined): icon is string {
  return !!icon?.startsWith("i-");
}

function resolveMealSyncTimezone(timezone?: string) {
  if (timezone && isValidTimezone(timezone))
    return timezone;
  const registered = getBrowserTimezone();
  if (registered && isValidTimezone(registered))
    return registered;
  try {
    const configured = useRuntimeConfig().public.tz;
    if (typeof configured === "string" && isValidTimezone(configured))
      return configured;
  }
  catch {
  }
  return "America/Chicago";
}

export function getMealSyncWindow(now: Date = new Date(), timezone?: string) {
  const zone = resolveMealSyncTimezone(timezone);
  const zoned = fromDate(now, zone);
  const currentMonthStart = new CalendarDate(zoned.year, zoned.month, 1);
  const start = currentMonthStart.subtract({ months: 1 });
  const end = currentMonthStart.add({ months: 4 }).subtract({ days: 1 });
  return {
    start: start.toString(),
    end: end.toString(),
  };
}

export function formatDurationMinutes(minutes?: number | null): string | null {
  const rounded = Math.round(minutes ?? 0);
  if (!Number.isFinite(rounded) || rounded <= 0)
    return null;
  return formatDuration(
    intervalToDuration({ start: 0, end: rounded * 60_000 }),
    { format: ["days", "hours", "minutes"] },
  ) || null;
}

export async function createIntegrationService(
  integration: Integration,
): Promise<IntegrationService | null> {
  ensureInitialized();
  try {
    const serviceFactory = getServiceFactories().find(sf => sf.key === integration.service);

    if (!serviceFactory) {
      consola.warn(`No service factory found for integration service: ${integration.service}`);
      return null;
    }

    return serviceFactory.factory(
      integration.id,
      integration.apiKey || "",
      integration.baseUrl || "",
      integration.settings ?? undefined,
      integration.types,
    );
  }
  catch (error) {
    consola.error(
      `Failed to create integration service for ${integration.service}:`,
      error,
    );
    return null;
  }
}
