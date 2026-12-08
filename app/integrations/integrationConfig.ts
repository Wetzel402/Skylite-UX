import type { JsonObject } from "type-fest";

import type { ShoppingListItem, TodoListItem } from "~/types/database";
import type { ICalSettings, IntegrationConfig } from "~/types/integrations";
import type { DialogField } from "~/types/ui";

import {
  createGoogleCalendarService,
  startGoogleCalendarOAuth,
} from "./google_calendar/googleCalendar";
import { createICalService } from "./iCal/iCalendar";
import {
  createMealieService,
  getMealieFieldsForItem,
} from "./mealie/mealie";
import { createShiftsService } from "./shifts/shifts";
import {
  createTandoorService,
  getTandoorFieldsForItem,
} from "./tandoor/tandoor";

const serviceFactoryMap = {
  iCal: (
    _id: string,
    _apiKey: string,
    baseUrl: string,
    settings?: JsonObject,
  ) => {
    const iCalSettings = settings as ICalSettings;
    const eventColor = iCalSettings?.eventColor || "#06b6d4";
    const user = iCalSettings?.user;
    const useUserColors = iCalSettings?.useUserColors || false;
    return createICalService(_id, baseUrl, eventColor, user, useUserColors);
  },
  google: (
    _id: string,
    _apiKey: string,
    _baseUrl: string,
    _settings?: JsonObject,
  ) => createGoogleCalendarService(_id),
  shifts: (
    _id: string,
    _apiKey: string,
    _baseUrl: string,
    settings?: JsonObject,
  ) => createShiftsService(_id, _apiKey, _baseUrl, settings as ICalSettings),
  mealie: (
    id: string,
    apiKey: string,
    baseUrl: string,
    _settings?: JsonObject,
    types: string[] = [],
  ) => createMealieService(id, apiKey, baseUrl, types),
  tandoor: (
    id: string,
    apiKey: string,
    baseUrl: string,
    _settings?: JsonObject,
    types: string[] = [],
  ) => createTandoorService(id, apiKey, baseUrl, types),
} as const;

const fieldFilters: Partial<Record<string, (
  item: ShoppingListItem | null | undefined,
  allFields: { key: string }[],
) => { key: string }[]>> = {
  mealie: getMealieFieldsForItem,
  tandoor: getTandoorFieldsForItem,
};

export const integrationConfigs: IntegrationConfig[] = [
  // ================================================
  // Calendar integration configs can support the following capabilities:
  // - get_events: Can get events from the calendar
  // - add_events: Can add events to the calendar
  // - edit_events: Can edit events in the calendar
  // - delete_events: Can delete events from the calendar
  // - oauth: Can authenticate using OAuth
  // - select_calendars: Can select calendars from the user's account
  //   - individual calendars define access role: read or write
  //   - if access role is read, add_events, edit_events, and delete_events permissions are stripped
  // - select_users: Can select users to link to the calendar event (currently only enables the user selection in the event dialog if declared)
  // ================================================
  {
    service: "iCal",
    label: "iCal ICS Feed",
    defaultName: "iCal",
    types: [{ type: "calendar", syncInterval: 10, capabilities: ["get_events"] }],
    settingsFields: [
      {
        key: "baseUrl",
        label: "URL",
        type: "url" as const,
        placeholder: "https://example.com/calendar.ics",
        required: true,
        description: "Your iCal URL",
      },
      {
        key: "user",
        label: "User",
        type: "text" as const,
        placeholder: "Jane Doe",
        required: false,
        description:
          "Select user(s) to link to this calendar or choose an event color",
      },
      {
        key: "eventColor",
        label: "Event Color",
        type: "color" as const,
        placeholder: "#06b6d4",
        required: false,
      },
      {
        key: "useUserColors",
        label: "Use User Profile Colors",
        type: "boolean" as const,
        required: false,
        description:
          "Use individual user profile colors for events instead of a single event color",
      },
    ],
    icon: "i-lucide-calendar",
    dialogFields: [],
  },
  {
    service: "google",
    label: "Google",
    defaultName: "Google",
    types: [
      {
        type: "calendar",
        syncInterval: 10,
        capabilities: [
          "get_events",
          "edit_events",
          "add_events",
          "delete_events",
          "oauth",
          "select_calendars",
        ],
      },
    ],
    settingsFields: [
      {
        key: "clientId",
        label: "Client ID",
        type: "text" as const,
        placeholder: "paste your client id here",
        required: true,
        description: "Your Google OAuth Client ID",
      },
      {
        key: "clientSecret",
        label: "Client Secret",
        type: "password" as const,
        placeholder: "paste your client secret here",
        required: true,
        description:
          "Your Google OAuth Client Secret (required for server-side token exchange)",
      },
    ],
    icon: "https://cdn.jsdelivr.net/gh/selfhst/icons@main/svg/google.svg",
    dialogFields: [],
    setupDialog: "calendarSelect",
    setupDialogLabel: "Select Calendars",
    startOAuth: startGoogleCalendarOAuth,
  },
  {
    service: "shifts",
    label: "Shifts",
    defaultName: "Shifts",
    types: [{ type: "calendar", syncInterval: 10, capabilities: ["get_events"] }],
    settingsFields: [
      {
        key: "user",
        label: "User",
        type: "text" as const,
        placeholder: "Jane Doe",
        required: false,
        description:
          "Select user(s) to link to shift events",
      },
    ],
    icon: "i-lucide-calendar-clock",
    dialogFields: [],
    setupDialog: "shiftsConfig",
    setupDialogLabel: "Configure Shifts",
  },
  // ================================================
  // Shopping integration configs can support the following list-level capabilities:
  // - add_items: Can add new items to lists
  // - clear_items: Can clear completed items from lists
  // - edit_items: Can edit existing items in lists
  // - delete_items: Can delete items from lists
  // ================================================
  // Meal integration configs can support the following capabilities:
  // - get_meals: Can get planned meals
  // - add_meals: Can add meals to the plan
  // - edit_meals: Can edit planned meals
  // - delete_meals: Can delete planned meals
  // - search_recipes: Can search recipes when planning a meal
  // - random_recipes: Can pick a random recipe when planning a meal
  // - view_recipes: Can show a recipe's ingredients and instructions
  // - add_to_shopping: Can add a recipe's ingredients to a shopping list
  // ================================================
  {
    service: "tandoor",
    label: "Tandoor",
    defaultName: "Tandoor",
    types: [
      { type: "shopping", syncInterval: 5, capabilities: ["add_items", "edit_items"] },
      {
        type: "meal",
        syncInterval: 10,
        capabilities: ["get_meals", "add_meals", "edit_meals", "delete_meals", "search_recipes", "random_recipes", "view_recipes", "add_to_shopping"],
      },
    ],
    settingsFields: [
      {
        key: "apiKey",
        label: "API Key",
        type: "password" as const,
        placeholder: "Scope needs to be \"read write\"",
        required: true,
        description: "Your Tandoor API key for authentication",
      },
      {
        key: "baseUrl",
        label: "Base URL",
        type: "url" as const,
        placeholder: "http://your-tandoor-instance:port",
        required: true,
        description: "The base URL of your Tandoor instance",
      },
    ],
    icon: "https://cdn.jsdelivr.net/gh/selfhst/icons/svg/tandoor-recipes.svg",
    dialogFields: [
      {
        key: "name",
        label: "Item Name",
        type: "text" as const,
        placeholder: "Milk, Bread, Apples, etc.",
        required: true,
        canEdit: true,
      },
      {
        key: "quantity",
        label: "Quantity",
        type: "number" as const,
        min: 0,
        canEdit: true,
      },
      {
        key: "unit",
        label: "Unit",
        type: "text" as const,
        placeholder: "kg, g, cup...",
        canEdit: true,
      },
    ],
  },
  {
    service: "mealie",
    label: "Mealie",
    defaultName: "Mealie",
    types: [
      { type: "shopping", syncInterval: 5, capabilities: ["add_items", "clear_items", "edit_items"] },
      {
        type: "meal",
        syncInterval: 10,
        capabilities: ["get_meals", "add_meals", "edit_meals", "delete_meals", "search_recipes", "random_recipes", "view_recipes", "add_to_shopping"],
      },
    ],
    settingsFields: [
      {
        key: "apiKey",
        label: "API Key",
        type: "password" as const,
        placeholder: "Enter your Mealie API key",
        required: true,
        description: "Your Mealie API key for authentication",
      },
      {
        key: "baseUrl",
        label: "Base URL",
        type: "url" as const,
        placeholder: "http://your-mealie-instance:port",
        required: true,
        description: "The base URL of your Mealie instance",
      },
    ],
    icon: "https://cdn.jsdelivr.net/gh/selfhst/icons/svg/mealie.svg",
    dialogFields: [
      {
        key: "quantity",
        label: "Quantity",
        type: "number" as const,
        min: 0,
        canEdit: true,
      },
      {
        key: "unit",
        label: "Unit",
        type: "text" as const,
        placeholder: "kg, g, cup...",
        canEdit: true,
      },
      {
        key: "notes",
        label: "Notes",
        type: "textarea" as const,
        placeholder: "Note...",
        canEdit: true,
      },
      {
        key: "food",
        label: "Food Item",
        type: "text" as const,
        placeholder: "Food name...",
        canEdit: true,
      },
    ],
  },
  // ================================================
  // TODO integration configs can support the following list-level capabilities:
  // ================================================
  // TODO: Add TODO integration configs
  // TODO: Define TODO capabilities
  // ================================================
];

export function getIntegrationFields(service: string): DialogField[] {
  const config = integrationConfigs.find(c => c.service === service);
  return config?.dialogFields || [];
}

export function getFieldsForItem(
  item: ShoppingListItem | TodoListItem | null | undefined,
  service: string | undefined,
  allFields: { key: string }[],
): { key: string }[] {
  const filterFields = service ? fieldFilters[service] : undefined;
  return filterFields
    ? filterFields(item as ShoppingListItem | null | undefined, allFields)
    : allFields;
}
export function getServiceFactories() {
  return integrationConfigs.map(config => ({
    key: config.service,
    factory: serviceFactoryMap[config.service as keyof typeof serviceFactoryMap],
  }));
}
