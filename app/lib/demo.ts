import { CalendarDate, CalendarDateTime, fromDate, toCalendarDate } from "@internationalized/date";
import { parseISO } from "date-fns";
import { toRaw } from "vue";

import type { CalendarEvent } from "~/types/calendar";
import type {
  CreateShoppingListItemInput,
  Integration,
  ShoppingListItem,
  ShoppingListWithItemsAndCount,
  ShoppingListWithOrder,
  TodoColumn,
  TodoWithUser,
  UpdateShoppingListItemInput,
  User,
} from "~/types/database";
import type {
  IntegrationService,
  MealPlanEntry,
  MealPlanInput,
  MealRecipe,
  MealRecipeIngredient,
  MealRecipeSummary,
  ShiftAssignmentItem,
  ShiftRotationItem,
} from "~/types/integrations";

import { DEFAULT_LOCAL_EVENT_COLOR, getBrowserTimezone } from "~/types/global";
import { getIntegrationCacheKey } from "~/types/sync";
import { isValidTimezone } from "~/types/ui";

import calendarEventsFixture from "../../demo/calendar-events.json";
import integrationCalendarEventsFixture from "../../demo/integration-calendar-events.json";
import integrationMealPlansFixture from "../../demo/integration-meal-plans.json";
import integrationShoppingListsFixture from "../../demo/integration-shopping-lists.json";
import integrationsFixture from "../../demo/integrations.json";
import recipesFixture from "../../demo/recipes.json";
import shiftsAssignmentsFixture from "../../demo/shifts-assignments.json";
import shiftsRotationsFixture from "../../demo/shifts-rotations.json";
import shoppingListsFixture from "../../demo/shopping-lists.json";
import todoColumnsFixture from "../../demo/todo-columns.json";
import todosFixture from "../../demo/todos.json";
import usersFixture from "../../demo/users.json";

const FIXTURE_ANCHOR = "2026-06-15";
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T/;
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const DEMO_NOTICE_TITLE = "Demo — changes aren't saved";
export const DEMO_NOTICE_DESCRIPTION = "This static demo keeps edits in memory until you reload.";

export type DemoStore = {
  users: User[];
  todoColumns: TodoColumn[];
  todos: TodoWithUser[];
  shoppingLists: ShoppingListWithOrder[];
  calendarEvents: CalendarEvent[];
  integrations: Integration[];
  integrationCalendarEvents: Record<string, CalendarEvent[]>;
  integrationShoppingLists: Record<string, ShoppingListWithItemsAndCount[]>;
  integrationMealPlans: Record<string, MealPlanEntry[]>;
  shiftsRotations: Record<string, ShiftRotationItem[]>;
  shiftsAssignments: Record<string, ShiftAssignmentItem[]>;
  recipes: MealRecipe[];
};

export function isDemoMode() {
  return Boolean(useRuntimeConfig().public.demo);
}

function cloneJson<T>(value: T): T {
  try {
    return structuredClone(toRaw(value));
  }
  catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

function shiftDateString(value: string, dayOffset: number) {
  if (ISO_DATE_TIME.test(value)) {
    const date = parseISO(value);
    return new Date(Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate() + dayOffset,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    )).toISOString();
  }
  if (ISO_DATE_ONLY.test(value)) {
    return parseCalendarDate(value).add({ days: dayOffset }).toString();
  }
  return value;
}

function shiftDates<T>(value: T, dayOffset: number): T {
  if (typeof value === "string") {
    return shiftDateString(value, dayOffset) as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => shiftDates(item, dayOffset)) as T;
  }
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      next[key] = shiftDates(child, dayOffset);
    }
    return next as T;
  }
  return value;
}

export function resolveDemoTimezone() {
  const registered = getBrowserTimezone();
  if (registered && isValidTimezone(registered))
    return registered;
  if (import.meta.client) {
    const visitorTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (visitorTimezone && isValidTimezone(visitorTimezone))
      return visitorTimezone;
  }
  try {
    const configured = useRuntimeConfig().public.tz;
    if (typeof configured === "string" && isValidTimezone(configured))
      return configured;
  }
  catch {
  }
  return "UTC";
}

function parseCalendarDate(value: string) {
  const [year = 0, month = 1, day = 1] = value.split("-").map(part => Number(part));
  return new CalendarDate(year, month, day);
}

function dayOffsetFromAnchor(now = new Date()) {
  const today = toCalendarDate(fromDate(now, resolveDemoTimezone()));
  const anchor = parseCalendarDate(FIXTURE_ANCHOR);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  const anchorUtc = Date.UTC(anchor.year, anchor.month - 1, anchor.day);
  return Math.round((todayUtc - anchorUtc) / 86_400_000);
}

function demoAvatarUrl(name: string, color: string | null | undefined) {
  const hex = (color || "#E5E7EB").replace("#", "");
  const expanded = hex.length === 3 ? hex.split("").map(c => c + c).join("") : hex;
  const safe = /^[0-9a-f]{6}$/i.test(expanded) ? expanded : "E5E7EB";
  const r = Number.parseInt(safe.slice(0, 2), 16);
  const g = Number.parseInt(safe.slice(2, 4), 16);
  const b = Number.parseInt(safe.slice(4, 6), 16);
  const sRGB = [r, g, b].map((c) => {
    const channel = c / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * sRGB[0]! + 0.7152 * sRGB[1]! + 0.0722 * sRGB[2]!;
  const whiteContrast = (Math.max(luminance, 1) + 0.05) / (Math.min(luminance, 1) + 0.05);
  const blackContrast = (Math.max(luminance, 0) + 0.05) / (Math.min(luminance, 0) + 0.05);
  const text = blackContrast > whiteContrast ? "000000" : "FFFFFF";
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=${safe}&color=${text}&size=96`;
}

function withDemoAvatar<T extends { name: string; avatar?: string | null; color?: string | null }>(person: T): T {
  if (person.avatar)
    return person;
  return { ...person, avatar: demoAvatarUrl(person.name, person.color) };
}

export function resolveEmbeddedUser<T extends { id: string; name: string; avatar?: string | null; color?: string | null }>(
  embedded: T,
  usersById: Map<string, User>,
) {
  const canonical = usersById.get(embedded.id);
  if (!canonical)
    return embedded;
  return {
    ...embedded,
    name: canonical.name,
    avatar: canonical.avatar ?? null,
    color: canonical.color ?? null,
  };
}

export function resolveEmbeddedUsers<T extends { id: string; name: string; avatar?: string | null; color?: string | null }>(
  embeddedUsers: T[] | undefined,
  usersById: Map<string, User>,
) {
  if (!embeddedUsers)
    return embeddedUsers;
  return embeddedUsers.map(user => resolveEmbeddedUser(user, usersById));
}

function withResolvedEventUsers(events: CalendarEvent[], usersById: Map<string, User>) {
  return events.map(event => ({
    ...event,
    users: resolveEmbeddedUsers(event.users, usersById)?.map(withDemoAvatar),
  }));
}

export function resolveDemoAssetUrl(path: string | null | undefined, baseURL?: string) {
  if (!path)
    return null;
  if (/^https?:\/\//.test(path))
    return path;
  let base = baseURL ?? "/";
  if (baseURL === undefined) {
    try {
      base = useRuntimeConfig().app.baseURL || "/";
    }
    catch {
    }
  }
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  if (path.startsWith(normalizedBase))
    return path;
  return `${normalizedBase}${path.replace(/^\//, "")}`;
}

function withResolvedRecipeImage<T extends { imageUrl?: string | null }>(recipe: T): T {
  return {
    ...recipe,
    imageUrl: resolveDemoAssetUrl(recipe.imageUrl),
  };
}

function recipeSummary(recipe: MealRecipe): MealRecipeSummary {
  return {
    id: recipe.id,
    slug: recipe.slug,
    name: recipe.name,
    description: recipe.description,
    imageUrl: recipe.imageUrl,
    totalTime: recipe.totalTime,
  };
}

export function createDemoSeed(now = new Date()): DemoStore {
  const dayOffset = dayOffsetFromAnchor(now);
  const recipes = (cloneJson(recipesFixture) as unknown as MealRecipe[]).map(withResolvedRecipeImage);
  const recipesById = new Map(recipes.map(recipe => [recipe.id, recipe]));
  const recipesBySlug = new Map(recipes.map(recipe => [recipe.slug, recipe]));
  const integrationMealPlans = shiftDates(
    cloneJson(integrationMealPlansFixture),
    dayOffset,
  ) as unknown as Record<string, MealPlanEntry[]>;
  for (const meals of Object.values(integrationMealPlans)) {
    for (const meal of meals) {
      if (!meal.recipe)
        continue;
      const full = recipesById.get(meal.recipe.id) ?? recipesBySlug.get(meal.recipe.slug);
      meal.recipe = full
        ? recipeSummary(full)
        : {
            ...meal.recipe,
            imageUrl: resolveDemoAssetUrl(meal.recipe.imageUrl),
          };
    }
  }
  const users = (shiftDates(cloneJson(usersFixture), dayOffset) as unknown as User[]).map(withDemoAvatar);
  const usersById = new Map(users.map(user => [user.id, user]));
  const calendarEvents = withResolvedEventUsers(
    shiftDates(cloneJson(calendarEventsFixture), dayOffset) as unknown as CalendarEvent[],
    usersById,
  );
  const integrationCalendarEvents = Object.fromEntries(
    Object.entries(
      shiftDates(cloneJson(integrationCalendarEventsFixture), dayOffset) as unknown as Record<string, CalendarEvent[]>,
    ).map(([id, events]) => [id, withResolvedEventUsers(events, usersById)]),
  );
  const todoColumns = (shiftDates(cloneJson(todoColumnsFixture), dayOffset) as unknown as TodoColumn[]).map((column) => {
    if (!column.user)
      return column;
    const resolved = withDemoAvatar(resolveEmbeddedUser(column.user, usersById));
    return {
      ...column,
      name: column.userId ? resolved.name : column.name,
      user: {
        id: resolved.id,
        name: resolved.name,
        avatar: resolved.avatar ?? null,
      },
    };
  });
  const todos = (shiftDates(cloneJson(todosFixture), dayOffset) as unknown as TodoWithUser[]).map((todo) => {
    const columnUser = todo.todoColumn?.user;
    if (!columnUser || !todo.todoColumn)
      return todo;
    const resolved = withDemoAvatar(resolveEmbeddedUser(columnUser, usersById));
    return {
      ...todo,
      todoColumn: {
        ...todo.todoColumn,
        name: resolved.name,
        user: {
          id: resolved.id,
          name: resolved.name,
          avatar: resolved.avatar ?? null,
        },
      },
    };
  });
  const shiftsAssignments = Object.fromEntries(
    Object.entries(
      shiftDates(cloneJson(shiftsAssignmentsFixture), dayOffset) as unknown as Record<string, ShiftAssignmentItem[]>,
    ).map(([id, assignments]) => [
      id,
      assignments.map((assignment) => {
        if (!assignment.user)
          return assignment;
        const resolved = withDemoAvatar(resolveEmbeddedUser(assignment.user, usersById));
        return {
          ...assignment,
          user: {
            id: resolved.id,
            name: resolved.name,
            avatar: resolved.avatar ?? null,
            color: resolved.color ?? null,
          },
        };
      }),
    ]),
  );
  const store = {
    users,
    todoColumns,
    todos,
    shoppingLists: shiftDates(cloneJson(shoppingListsFixture), dayOffset) as unknown as ShoppingListWithOrder[],
    calendarEvents,
    integrations: shiftDates(cloneJson(integrationsFixture), dayOffset) as unknown as Integration[],
    integrationCalendarEvents,
    integrationShoppingLists: shiftDates(cloneJson(integrationShoppingListsFixture), dayOffset) as unknown as Record<string, ShoppingListWithItemsAndCount[]>,
    integrationMealPlans,
    shiftsRotations: shiftDates(cloneJson(shiftsRotationsFixture), dayOffset) as unknown as Record<string, ShiftRotationItem[]>,
    shiftsAssignments,
    recipes,
  };
  rebuildDemoShiftCalendarEvents(store, now);
  return store;
}

export function useDemoStore() {
  return useState<DemoStore>("demo-store", () => createDemoSeed());
}

export function ensureDemoStore() {
  const store = useDemoStore();
  if (!store.value) {
    store.value = createDemoSeed();
  }
  return store;
}

export function setNuxtData(key: string, value: unknown) {
  const nuxtApp = useNuxtApp();
  nuxtApp.payload.data[key] = value;
  const asyncData = nuxtApp._asyncData?.[key];
  if (asyncData?.data) {
    asyncData.data.value = value;
  }
}

export function publishDemoCalendarCaches(
  eventsByIntegration: Record<string, CalendarEvent[]>,
) {
  for (const [integrationId, events] of Object.entries(eventsByIntegration))
    setNuxtData(getIntegrationCacheKey("calendar", integrationId), events);
}

type DemoShiftSlot = {
  id: string;
  dayIndex: number;
  startTime: string;
  endTime: string;
  label: string | null;
  color: string | null;
  order: number;
};

type DemoShiftRotationWithSlots = ShiftRotationItem & {
  slots?: DemoShiftSlot[];
};

type DemoShiftsSettings = {
  eventColor?: string;
  user?: string[];
  useUserColors?: boolean;
};

function parseShiftTimeOfDay(value: string) {
  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match)
    return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59)
    return null;
  return { hour, minute };
}

function expandDemoShiftEvents(
  state: DemoStore,
  integration: Integration,
  startDate: Date,
  endDate: Date,
  timeZone: string,
) {
  const settings = (integration.settings ?? null) as DemoShiftsSettings | null;
  const eventColor = settings?.eventColor ?? DEFAULT_LOCAL_EVENT_COLOR;
  const userIds = settings?.user;
  const useUserColors = settings?.useUserColors ?? false;
  const usersById = new Map(state.users.map(user => [user.id, user]));
  const rotations = (state.shiftsRotations[integration.id] ?? []) as DemoShiftRotationWithSlots[];
  const assignments = state.shiftsAssignments[integration.id] ?? [];
  const events: CalendarEvent[] = [];
  const oneDayMs = 24 * 60 * 60 * 1000;
  const windowStart = Date.UTC(
    startDate.getUTCFullYear(),
    startDate.getUTCMonth(),
    startDate.getUTCDate(),
  );

  for (const rotation of rotations) {
    const { cycleDays } = rotation;
    if (cycleDays < 1)
      continue;
    const slots = [...(rotation.slots ?? [])].sort((a, b) => a.order - b.order);
    const rotationAssignments = assignments.filter(
      assignment => assignment.shiftRotationId === rotation.id,
    );
    for (const assignment of rotationAssignments) {
      const assignmentStartDate = new Date(assignment.startDate);
      const assignmentStart = Date.UTC(
        assignmentStartDate.getUTCFullYear(),
        assignmentStartDate.getUTCMonth(),
        assignmentStartDate.getUTCDate(),
      );
      const assignmentEnd = assignment.endDate
        ? new Date(assignment.endDate).getTime()
        : Number.POSITIVE_INFINITY;
      const assignmentUser = assignment.userId
        ? usersById.get(assignment.userId) ?? null
        : null;
      const user = assignmentUser
        ? {
            id: assignmentUser.id,
            name: assignmentUser.name,
            avatar: assignmentUser.avatar ?? null,
            color: assignmentUser.color ?? null,
          }
        : assignment.user;

      for (let t = windowStart; t <= endDate.getTime(); t += oneDayMs) {
        const d = new Date(t);
        if (t < assignmentStart || t > assignmentEnd)
          continue;

        const daysSince = Math.floor((t - assignmentStart) / oneDayMs);
        const dayIndex = daysSince % cycleDays;
        const slotsForDay = slots.filter(slot => slot.dayIndex === dayIndex);

        for (const slot of slotsForDay) {
          const startTime = parseShiftTimeOfDay(slot.startTime);
          const endTime = parseShiftTimeOfDay(slot.endTime);
          if (!startTime || !endTime)
            continue;
          const isOvernight = endTime.hour * 60 + endTime.minute <= startTime.hour * 60 + startTime.minute;
          const localStart = new CalendarDateTime(
            d.getUTCFullYear(),
            d.getUTCMonth() + 1,
            d.getUTCDate(),
            startTime.hour,
            startTime.minute,
          );
          const localEnd = localStart
            .set({ hour: endTime.hour, minute: endTime.minute })
            .add({ days: isOvernight ? 1 : 0 });
          const start = localStart.toDate(timeZone);
          const end = localEnd.toDate(timeZone);
          if (end.getTime() <= start.getTime())
            continue;
          const title = slot.label?.trim() || rotation.name;
          const users = useUserColors && user
            ? [{ id: user.id, name: user.name, avatar: user.avatar, color: user.color }]
            : undefined;
          const color = useUserColors && user?.color
            ? user.color
            : (slot.color ?? rotation.color ?? eventColor);

          events.push({
            id: `shift-${assignment.id}-${slot.id}-${d.getTime()}`,
            title,
            description: rotation.name,
            start,
            end,
            allDay: false,
            color: color ?? eventColor,
            integrationId: integration.id,
            users,
          });
        }
      }
    }
  }

  if (userIds?.length && !useUserColors) {
    const users = userIds
      .map(id => usersById.get(id))
      .filter((user): user is User => Boolean(user))
      .map(user => ({
        id: user.id,
        name: user.name,
        avatar: user.avatar ?? null,
        color: user.color ?? null,
      }));
    for (const event of events)
      event.users = users;
  }

  return events.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
}

export function rebuildDemoShiftCalendarEvents(state: DemoStore, now = new Date()) {
  const timeZone = resolveDemoTimezone();
  const startDate = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const endDate = new Date(now.getFullYear() + 2, now.getMonth(), now.getDate());

  for (const integration of state.integrations) {
    if (!integration.enabled)
      continue;
    if (integration.service !== "shifts")
      continue;
    if (!integration.types.includes("calendar"))
      continue;
    state.integrationCalendarEvents[integration.id] = expandDemoShiftEvents(
      state,
      integration,
      startDate,
      endDate,
      timeZone,
    );
  }
}

export function seedDemoIntegrationCaches() {
  const store = ensureDemoStore();
  for (const [integrationId, meals] of Object.entries(store.value.integrationMealPlans))
    setNuxtData(getIntegrationCacheKey("meal", integrationId), meals);
  for (const [integrationId, lists] of Object.entries(store.value.integrationShoppingLists))
    setNuxtData(getIntegrationCacheKey("shopping", integrationId), lists);
  publishDemoCalendarCaches(store.value.integrationCalendarEvents);
}

export function getDemoRecipe(slugOrId: string) {
  const recipe = findDemoRecipe(slugOrId);
  return recipe ? cloneJson(recipe) : null;
}

export function getDemoCalendarEvent(id: string, events?: CalendarEvent[]) {
  const calendarEvents = events ?? ensureDemoStore().value.calendarEvents;
  return calendarEvents.find(event => event.id === id);
}

export function createDemoId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function nextOrder(entries: { order?: number | null }[]) {
  return entries.reduce((max, entry) => Math.max(max, entry.order ?? 0), -1) + 1;
}

function findDemoRecipe(slugOrId: string) {
  const recipes = ensureDemoStore().value.recipes;
  return recipes.find(recipe => recipe.id === slugOrId || recipe.slug === slugOrId) ?? null;
}

function syncDemoIntegrationShoppingLists(integrationId: string, lists: ShoppingListWithItemsAndCount[]) {
  const store = ensureDemoStore();
  store.value.integrationShoppingLists = {
    ...store.value.integrationShoppingLists,
    [integrationId]: lists,
  };
  setNuxtData(getIntegrationCacheKey("shopping", integrationId), lists);
}

function syncDemoIntegrationMealPlans(integrationId: string, meals: MealPlanEntry[]) {
  const store = ensureDemoStore();
  store.value.integrationMealPlans = {
    ...store.value.integrationMealPlans,
    [integrationId]: meals,
  };
  setNuxtData(getIntegrationCacheKey("meal", integrationId), meals);
}

function getDemoShoppingLists(integrationId: string) {
  return ensureDemoStore().value.integrationShoppingLists[integrationId] ?? [];
}

function getDemoMealPlans(integrationId: string) {
  return ensureDemoStore().value.integrationMealPlans[integrationId] ?? [];
}

export function createDemoIntegrationService(integrationId: string): IntegrationService {
  async function updateShoppingListItem(itemId: string, updates: UpdateShoppingListItemInput) {
    const lists = getDemoShoppingLists(integrationId);
    let updated: ShoppingListItem | null = null;
    syncDemoIntegrationShoppingLists(
      integrationId,
      lists.map((list) => {
        const index = list.items.findIndex(item => item.id === itemId);
        if (index === -1)
          return list;
        const current = list.items[index];
        if (!current)
          return list;
        const items = [...list.items];
        const nextItem = { ...current, ...updates };
        items[index] = nextItem;
        updated = nextItem as unknown as ShoppingListItem;
        return { ...list, items, updatedAt: new Date() };
      }),
    );
    if (!updated)
      throw new Error("Shopping list item not found");
    return updated;
  }

  return {
    async initialize() {},
    async validate() {
      return true;
    },
    async getStatus() {
      return { isConnected: true, lastChecked: new Date() };
    },
    async getShoppingLists() {
      return getDemoShoppingLists(integrationId);
    },
    async addItemToList(listId: string, item: CreateShoppingListItemInput) {
      const lists = getDemoShoppingLists(integrationId);
      const list = lists.find(entry => entry.id === listId);
      if (!list)
        throw new Error("Shopping list not found");
      const created = {
        id: createDemoId("demo-shop-item"),
        name: item.name,
        quantity: item.quantity ?? 1,
        unit: item.unit ?? null,
        checked: item.checked ?? false,
        notes: item.notes ?? null,
        order: nextOrder(list.items),
        shoppingListId: listId,
        label: item.label ?? null,
        food: item.food ?? null,
        source: "integration" as const,
        integrationId,
      };
      syncDemoIntegrationShoppingLists(
        integrationId,
        lists.map((entry) => {
          if (entry.id !== listId)
            return entry;
          const items = [...entry.items, created];
          return { ...entry, items, _count: { items: items.length }, updatedAt: new Date() };
        }),
      );
      return created;
    },
    updateShoppingListItem,
    async toggleItem(itemId: string, checked: boolean) {
      return updateShoppingListItem(itemId, { checked });
    },
    async deleteShoppingListItems(ids: string[]) {
      const idSet = new Set(ids);
      syncDemoIntegrationShoppingLists(
        integrationId,
        getDemoShoppingLists(integrationId).map((list) => {
          const items = list.items.filter(item => !idSet.has(item.id));
          if (items.length === list.items.length)
            return list;
          return { ...list, items, _count: { items: items.length }, updatedAt: new Date() };
        }),
      );
    },
    async getMealPlans(startDate?: string, endDate?: string) {
      return getDemoMealPlans(integrationId).filter((entry) => {
        if (startDate && entry.date < startDate)
          return false;
        if (endDate && entry.date > endDate)
          return false;
        return true;
      });
    },
    async createMealPlan(input: MealPlanInput) {
      const recipe = input.recipeId ? findDemoRecipe(input.recipeId) : null;
      const entry = {
        id: createDemoId("demo-meal"),
        integrationId,
        date: input.date,
        entryType: input.entryType,
        title: input.title || recipe?.name || "",
        text: input.text,
        recipe: recipe ? recipeSummary(recipe) : null,
      };
      syncDemoIntegrationMealPlans(integrationId, [...getDemoMealPlans(integrationId), entry]);
      return entry;
    },
    async updateMealPlan(entry: MealPlanEntry, input: MealPlanInput) {
      const recipe = input.recipeId ? findDemoRecipe(input.recipeId) : null;
      const next = {
        ...entry,
        date: input.date,
        entryType: input.entryType,
        title: input.title || recipe?.name || entry.title,
        text: input.text,
        recipe: recipe ? recipeSummary(recipe) : input.recipeId === null ? null : entry.recipe,
      };
      syncDemoIntegrationMealPlans(
        integrationId,
        getDemoMealPlans(integrationId).map(item => item.id === entry.id ? next : item),
      );
      return next;
    },
    async deleteMealPlan(id: string) {
      syncDemoIntegrationMealPlans(
        integrationId,
        getDemoMealPlans(integrationId).filter(entry => entry.id !== id),
      );
    },
    async searchRecipes(query: string) {
      const trimmed = query.trim().toLowerCase();
      const recipes = ensureDemoStore().value.recipes;
      const matched = trimmed
        ? recipes.filter(recipe =>
            recipe.name.toLowerCase().includes(trimmed)
            || (recipe.description?.toLowerCase().includes(trimmed) ?? false))
        : recipes;
      return matched.map(recipeSummary);
    },
    async getRandomRecipe() {
      const recipes = ensureDemoStore().value.recipes;
      if (!recipes.length)
        return null;
      const recipe = recipes[Math.floor(Math.random() * recipes.length)];
      return recipe ? recipeSummary(recipe) : null;
    },
    async getRecipe(slug: string) {
      const recipe = getDemoRecipe(slug);
      if (!recipe)
        throw new Error("Recipe not found");
      return recipe;
    },
    async getShoppingListOptions() {
      return getDemoShoppingLists(integrationId).map(list => ({ id: list.id, name: list.name }));
    },
    async addRecipeToShoppingList(
      listId: string,
      recipeId: string,
      ingredients?: MealRecipeIngredient[],
    ) {
      let recipeIngredients = ingredients;
      if (recipeIngredients === undefined) {
        const recipe = getDemoRecipe(recipeId);
        if (!recipe)
          throw new Error("Recipe not found");
        recipeIngredients = recipe.ingredients;
      }
      if (!recipeIngredients.length)
        return;
      const lists = getDemoShoppingLists(integrationId);
      const list = lists.find(entry => entry.id === listId);
      if (!list)
        throw new Error("Shopping list not found");
      let order = nextOrder(list.items);
      const created = recipeIngredients.map((ingredient) => {
        const item = {
          id: createDemoId("demo-shop-item"),
          name: ingredient.text,
          quantity: 1,
          unit: null,
          checked: false,
          notes: ingredient.title,
          order,
          shoppingListId: listId,
          label: null,
          food: ingredient.text,
          source: "integration" as const,
          integrationId,
        };
        order += 1;
        return item;
      });
      syncDemoIntegrationShoppingLists(
        integrationId,
        lists.map((entry) => {
          if (entry.id !== listId)
            return entry;
          const items = [...entry.items, ...created];
          return { ...entry, items, _count: { items: items.length }, updatedAt: new Date() };
        }),
      );
    },
  } as IntegrationService;
}

export function registerDemoIntegrationServices(
  services: Map<string, IntegrationService>,
) {
  const store = ensureDemoStore();
  for (const integration of store.value.integrations) {
    if (!integration.enabled)
      continue;
    if (!integration.types.some(type => type === "meal" || type === "shopping"))
      continue;
    services.set(integration.id, createDemoIntegrationService(integration.id));
  }
}

export function demoIntegrationUsesFakeService(integration: Integration) {
  return integration.types.some(type => type === "meal" || type === "shopping");
}
