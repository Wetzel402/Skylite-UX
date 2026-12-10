import type { Ref } from "vue";

import { consola } from "consola";
import { addDays, format } from "date-fns";

import type { CalendarEvent } from "~/types/calendar";
import type {
  MealIntegrationService,
  MealPlanEntry,
  MealPlanInput,
  MealRecipe,
  MealRecipeIngredient,
  MealRecipeSummary,
  MealShoppingListOption,
} from "~/types/integrations";

import { integrationConfigs } from "~/integrations/integrationConfig";
import {
  createDemoIntegrationService,
  getDemoRecipe,
  isDemoMode,
} from "~/lib/demo";
import { getErrorMessage } from "~/types/errors";
import {
  getIntegrationCapabilities,
  getMealSyncWindow,
  MEAL_ENTRY_TYPES,
} from "~/types/integrations";
import { MEAL_ENTRY_TYPE_OPTIONS } from "~/types/ui";

import { useCalendar } from "./useCalendar";
import { useIntegrations } from "./useIntegrations";
import { useSyncManager } from "./useSyncManager";

const DATE_FORMAT = "yyyy-MM-dd";
const MEAL_SUMMARY_EVENT_PREFIX = "meals:";

function enumerateDateKeys(startDate: string, endDate: string) {
  const dates: string[] = [];
  let cursor = new Date(`${startDate}T12:00:00`);
  const last = new Date(`${endDate}T12:00:00`);
  while (cursor <= last) {
    dates.push(format(cursor, DATE_FORMAT));
    cursor = addDays(cursor, 1);
  }
  return dates;
}

function getAllDayRange(date: string): Pick<CalendarEvent, "start" | "end" | "allDay"> {
  const start = new Date(`${date}T00:00:00.000Z`);
  const end = new Date(Date.UTC(
    start.getUTCFullYear(),
    start.getUTCMonth(),
    start.getUTCDate() + 1,
  ));
  return { start, end, allDay: true };
}

export function createRequestGeneration() {
  let current = 0;
  return {
    next() {
      current += 1;
      return current;
    },
    isCurrent(id: number) {
      return id === current;
    },
    invalidate() {
      current += 1;
    },
  };
}

export function getMealEventId(entry: Pick<MealPlanEntry, "integrationId" | "id">): string {
  return `${entry.integrationId}:${entry.id}`;
}

export function sortMealEntries(entries: MealPlanEntry[]): MealPlanEntry[] {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date)
      return a.date.localeCompare(b.date);
    return MEAL_ENTRY_TYPES.indexOf(a.entryType) - MEAL_ENTRY_TYPES.indexOf(b.entryType);
  });
}

export function mealEntryDisplayTitle(entry: Pick<MealPlanEntry, "title" | "recipe">) {
  return entry.title || entry.recipe?.name || "";
}

export function mealEntryDisplayNote(entry: Pick<MealPlanEntry, "text" | "recipe" | "title">) {
  const text = entry.text.trim();
  if (!text)
    return "";
  const duplicates = [entry.recipe?.name, entry.recipe?.description, entry.title]
    .flatMap(value => value ? [value.trim().toLowerCase()] : []);
  if (duplicates.includes(text.toLowerCase()))
    return "";
  return text;
}

export function mealEntryToCalendarEvent(entry: MealPlanEntry): CalendarEvent {
  return {
    id: getMealEventId(entry),
    title: mealEntryDisplayTitle(entry),
    description: mealEntryDisplayNote(entry),
    ...getAllDayRange(entry.date),
    integrationId: entry.integrationId,
  };
}

export function isMealSummaryEvent(event: Pick<CalendarEvent, "id">): boolean {
  return event.id.startsWith(MEAL_SUMMARY_EVENT_PREFIX);
}

export function getMealSummaryDate(event: Pick<CalendarEvent, "id">): string | null {
  return isMealSummaryEvent(event) ? event.id.slice(MEAL_SUMMARY_EVENT_PREFIX.length) : null;
}

export function getMealsByDate(entries: MealPlanEntry[]): Map<string, MealPlanEntry[]> {
  const byDate = new Map<string, MealPlanEntry[]>();
  sortMealEntries(entries).forEach((entry) => {
    byDate.set(entry.date, [...(byDate.get(entry.date) ?? []), entry]);
  });
  return byDate;
}

export function mealDayToCalendarEvent(date: string, entries: MealPlanEntry[]): CalendarEvent {
  const sorted = sortMealEntries(entries);
  return {
    id: `${MEAL_SUMMARY_EVENT_PREFIX}${date}`,
    title: sorted.map(entry => mealEntryDisplayTitle(entry)).join(" · "),
    description: sorted
      .map(entry => `${MEAL_ENTRY_TYPE_OPTIONS[entry.entryType]?.label ?? entry.entryType}: ${mealEntryDisplayTitle(entry)}`)
      .join("\n"),
    ...getAllDayRange(date),
  };
}

export function useMealPlans() {
  const { formatLocalDateKey } = useCalendar();
  const { getIntegrationsByType, getService, getIntegrationLabel } = useIntegrations();
  const { getCachedIntegrationData, setCachedIntegrationData, triggerImmediateSync } = useSyncManager();

  const rangeMeals = useState<Record<string, MealPlanEntry[]>>("meal-plans-ranges", () => ({}));
  const fetchedRanges = useState<Record<string, number>>("meal-plans-fetched-ranges", () => ({}));
  const rangeEpoch = useState("meal-plans-range-epoch", () => 0);
  const rangeReadSeq = useState("meal-plans-range-read-seq", () => 0);
  const rangeDateOwners = useState<Record<string, number>>("meal-plans-range-date-owners", () => ({}));
  const rangeDateClaimPrev = useState<Record<string, number | undefined>>("meal-plans-range-date-claim-prev", () => ({}));
  const rangeDateCovered = useState<Record<string, number>>("meal-plans-range-date-covered", () => ({}));
  const rangeReadsInFlight = useState<Record<number, true>>("meal-plans-range-reads-in-flight", () => ({}));
  const rangeIdOwners = useState<Record<string, number>>("meal-plans-range-id-owners", () => ({}));
  const pendingMutations = useState("meal-plans-pending-mutations", () => 0);
  const deferredRanges = useState<Record<string, { start: string; end: string }>>("meal-plans-deferred-ranges", () => ({}));
  const rangeErrors = useState<Record<string, string>>("meal-plans-range-errors", () => ({}));

  const mealIntegrations = computed(() => getIntegrationsByType("meal"));
  const hasMealIntegrations = computed(() => mealIntegrations.value.length > 0);
  const meals = computed(() => {
    const byId = new Map<string, MealPlanEntry>();
    mealIntegrations.value.forEach((integration) => {
      [...getCachedMeals(integration.id), ...(rangeMeals.value[integration.id] ?? [])]
        .forEach(entry => byId.set(getMealEventId(entry), entry));
    });
    return sortMealEntries(Array.from(byId.values()));
  });
  const mealsByEventId = computed(() =>
    new Map(meals.value.map(entry => [getMealEventId(entry), entry])),
  );

  function rangeViewKey(startDate: string, endDate: string) {
    return `${startDate}:${endDate}`;
  }

  function clearRangeError(startDate: string, endDate: string) {
    const key = rangeViewKey(startDate, endDate);
    if (!(key in rangeErrors.value))
      return;
    const { [key]: _, ...rest } = rangeErrors.value;
    rangeErrors.value = rest;
  }

  function setRangeError(startDate: string, endDate: string, message: string) {
    rangeErrors.value = {
      ...rangeErrors.value,
      [rangeViewKey(startDate, endDate)]: message,
    };
  }

  function getRangeLoadError(start: Date, end: Date) {
    return rangeErrors.value[rangeViewKey(formatLocalDateKey(start), formatLocalDateKey(end))] ?? null;
  }

  function invalidateRangeReads() {
    rangeEpoch.value++;
    rangeDateCovered.value = {};
  }

  function dateOwnerKey(integrationId: string, date: string) {
    return `${integrationId}:${date}`;
  }

  function idOwnerKey(integrationId: string, mealId: string) {
    return `${integrationId}:${mealId}`;
  }

  function claimPrevKey(requestId: number, dateKey: string) {
    return `${requestId}:${dateKey}`;
  }

  function isDateCovered(integrationId: string, date: string) {
    return rangeDateCovered.value[dateOwnerKey(integrationId, date)] != null;
  }

  function markDatesCovered(integrationId: string, dates: string[], requestId: number) {
    if (!dates.length)
      return;
    const next = { ...rangeDateCovered.value };
    for (const date of dates)
      next[dateOwnerKey(integrationId, date)] = requestId;
    rangeDateCovered.value = next;
  }

  function claimRangeDates(integrationId: string, dates: string[], requestId: number) {
    const next = { ...rangeDateOwners.value };
    const prev = { ...rangeDateClaimPrev.value };
    for (const date of dates) {
      const key = dateOwnerKey(integrationId, date);
      prev[claimPrevKey(requestId, key)] = next[key];
      next[key] = requestId;
    }
    rangeDateClaimPrev.value = prev;
    rangeDateOwners.value = next;
  }

  function claimRangeIds(integrationId: string, mealIds: string[], requestId: number) {
    if (!mealIds.length)
      return;
    const next = { ...rangeIdOwners.value };
    for (const mealId of mealIds)
      next[idOwnerKey(integrationId, mealId)] = requestId;
    rangeIdOwners.value = next;
  }

  function releaseRangeDates(
    integrationId: string,
    dates: string[],
    requestId: number,
    restore: boolean,
  ) {
    const next = { ...rangeDateOwners.value };
    const prev = { ...rangeDateClaimPrev.value };
    let changed = false;
    for (const date of dates) {
      const key = dateOwnerKey(integrationId, date);
      const prevKey = claimPrevKey(requestId, key);
      const previous = prev[prevKey];
      delete prev[prevKey];
      if (next[key] !== requestId)
        continue;
      if (restore && previous != null && rangeReadsInFlight.value[previous])
        next[key] = previous;
      else
        delete next[key];
      changed = true;
    }
    rangeDateClaimPrev.value = prev;
    if (changed)
      rangeDateOwners.value = next;
  }

  function finishRangeRead(requestId: number) {
    if (!(requestId in rangeReadsInFlight.value))
      return;
    const { [requestId]: _, ...rest } = rangeReadsInFlight.value;
    rangeReadsInFlight.value = rest;
  }

  function eligibleDatesFor(integrationId: string, dates: string[], requestId: number) {
    return new Set(
      dates.filter((date) => {
        const owner = rangeDateOwners.value[dateOwnerKey(integrationId, date)];
        if (isDateCovered(integrationId, date))
          return owner === requestId;
        return owner == null || owner === requestId;
      }),
    );
  }

  function canApplyMealId(integrationId: string, mealId: string, requestId: number) {
    const owner = rangeIdOwners.value[idOwnerKey(integrationId, mealId)];
    return owner == null || owner <= requestId;
  }

  function clearRangeMarker(rangeKey: string, requestId: number) {
    if (fetchedRanges.value[rangeKey] !== requestId)
      return false;
    const { [rangeKey]: _, ...rest } = fetchedRanges.value;
    fetchedRanges.value = rest;
    return true;
  }

  function clearCompletedMarkersForUncoveredDates(integrationId: string, dates: string[]) {
    const retryRanges: { start: string; end: string }[] = [];
    if (!dates.length)
      return retryRanges;
    const uncovered = new Set(dates.filter(date => !isDateCovered(integrationId, date)));
    if (!uncovered.size)
      return retryRanges;
    fetchedRanges.value = Object.fromEntries(
      Object.entries(fetchedRanges.value).filter(([key, requestId]) => {
        if (!key.startsWith(`${integrationId}:`))
          return true;
        if (rangeReadsInFlight.value[requestId])
          return true;
        const rangePart = key.slice(integrationId.length + 1);
        const separator = rangePart.indexOf(":");
        if (separator < 0)
          return true;
        const rangeStart = rangePart.slice(0, separator);
        const rangeEnd = rangePart.slice(separator + 1);
        if (!enumerateDateKeys(rangeStart, rangeEnd).some(date => uncovered.has(date)))
          return true;
        retryRanges.push({ start: rangeStart, end: rangeEnd });
        return false;
      }),
    );
    return retryRanges;
  }

  function queueDeferredRange(startDate: string, endDate: string) {
    deferredRanges.value = {
      ...deferredRanges.value,
      [`${startDate}:${endDate}`]: { start: startDate, end: endDate },
    };
  }

  function flushDeferredRanges() {
    if (pendingMutations.value > 0)
      return;
    const pending = Object.values(deferredRanges.value);
    deferredRanges.value = {};
    if (!pending.length)
      return;
    const markers = new Set(
      pending.flatMap(({ start, end }) =>
        mealIntegrations.value.map(integration => `${integration.id}:${start}:${end}`),
      ),
    );
    fetchedRanges.value = Object.fromEntries(
      Object.entries(fetchedRanges.value).filter(([key]) => !markers.has(key)),
    );
    Promise.all(pending.map(({ start, end }) =>
      ensureRange(new Date(`${start}T12:00:00`), new Date(`${end}T12:00:00`)),
    )).catch((err) => {
      consola.error("Use Meal Plans: Failed to refresh deferred meal ranges:", err);
    });
  }

  async function runMealMutation<T>(work: () => Promise<T>) {
    pendingMutations.value++;
    invalidateRangeReads();
    try {
      return await work();
    }
    finally {
      pendingMutations.value = Math.max(0, pendingMutations.value - 1);
      if (pendingMutations.value === 0)
        flushDeferredRanges();
    }
  }

  function trackMealRange(range: Ref<{ start: Date; end: Date }>, enabled: () => boolean = () => true) {
    const mealIntegrationIds = computed(() => mealIntegrations.value.map(integration => integration.id));
    watch([range, enabled, mealIntegrationIds], ([value, isEnabled]) => {
      if (import.meta.client && isEnabled && mealIntegrationIds.value.length)
        ensureRange(value.start, value.end);
    }, { immediate: true });

    return computed(() => {
      const start = formatLocalDateKey(range.value.start);
      const end = formatLocalDateKey(range.value.end);
      return meals.value.filter(entry => entry.date >= start && entry.date <= end);
    });
  }

  function hasMealCapability(integrationId: string, capability: string): boolean {
    const integration = mealIntegrations.value.find(item => item.id === integrationId);
    const config = integrationConfigs.find(item => item.service === integration?.service);
    return getIntegrationCapabilities(config, ["meal"]).includes(capability);
  }

  function getMealService(integrationId: string): MealIntegrationService {
    const service = getService(integrationId);
    if (service)
      return service as MealIntegrationService;
    if (isDemoMode())
      return createDemoIntegrationService(integrationId) as MealIntegrationService;
    throw new Error(`Integration service not found for ${integrationId}`);
  }

  function getCachedMeals(integrationId: string): MealPlanEntry[] {
    const cached = getCachedIntegrationData("meal", integrationId);
    return Array.isArray(cached) ? [...(cached as MealPlanEntry[])] : [];
  }

  function setRangeMeals(integrationId: string, entries: MealPlanEntry[]) {
    rangeMeals.value = { ...rangeMeals.value, [integrationId]: entries };
  }

  function removeLocal(entry: MealPlanEntry) {
    setCachedIntegrationData("meal", entry.integrationId, getCachedMeals(entry.integrationId).filter(item => item.id !== entry.id));
    setRangeMeals(entry.integrationId, (rangeMeals.value[entry.integrationId] ?? []).filter(item => item.id !== entry.id));
  }

  function upsertLocal(entry: MealPlanEntry) {
    removeLocal(entry);
    const syncWindow = getMealSyncWindow();
    if (entry.date >= syncWindow.start && entry.date <= syncWindow.end)
      setCachedIntegrationData("meal", entry.integrationId, [...getCachedMeals(entry.integrationId), entry]);
    else
      setRangeMeals(entry.integrationId, [...(rangeMeals.value[entry.integrationId] ?? []), entry]);
  }

  function syncInBackground(integrationId: string) {
    triggerImmediateSync(integrationId).catch((err) => {
      consola.warn(`Use Meal Plans: Background sync failed for integration ${getIntegrationLabel(integrationId)}:`, err);
    });
  }

  async function ensureRange(start: Date, end: Date) {
    const syncWindow = getMealSyncWindow();
    const startDate = formatLocalDateKey(start);
    const endDate = formatLocalDateKey(end);
    if (startDate >= syncWindow.start && endDate <= syncWindow.end) {
      clearRangeError(startDate, endDate);
      return;
    }

    if (pendingMutations.value > 0) {
      queueDeferredRange(startDate, endDate);
      return;
    }

    let stale = false;
    let hadFailure = false;
    const retryRanges: { start: string; end: string }[] = [];
    await Promise.all(mealIntegrations.value.map(async (integration) => {
      const rangeKey = `${integration.id}:${startDate}:${endDate}`;
      const coveredDates = enumerateDateKeys(startDate, endDate);
      const existingRequestId = fetchedRanges.value[rangeKey];
      if (existingRequestId != null) {
        if (rangeReadsInFlight.value[existingRequestId])
          return;
        if (coveredDates.every(date => isDateCovered(integration.id, date))) {
          clearRangeError(startDate, endDate);
          return;
        }
        const uncovered = coveredDates.filter(date => !isDateCovered(integration.id, date));
        if (uncovered.some((date) => {
          const owner = rangeDateOwners.value[dateOwnerKey(integration.id, date)];
          return owner != null && rangeReadsInFlight.value[owner];
        })) {
          return;
        }
        clearRangeMarker(rangeKey, existingRequestId);
      }
      const epoch = rangeEpoch.value;
      rangeReadSeq.value += 1;
      const requestId = rangeReadSeq.value;
      fetchedRanges.value = { ...fetchedRanges.value, [rangeKey]: requestId };
      rangeReadsInFlight.value = { ...rangeReadsInFlight.value, [requestId]: true };
      claimRangeDates(integration.id, coveredDates, requestId);
      try {
        const entries = await getMealService(integration.id).getMealPlans(startDate, endDate);
        if (epoch !== rangeEpoch.value) {
          if (clearRangeMarker(rangeKey, requestId)) {
            if (pendingMutations.value > 0)
              queueDeferredRange(startDate, endDate);
            else
              stale = true;
          }
          releaseRangeDates(integration.id, coveredDates, requestId, true);
          return;
        }
        const eligibleDates = eligibleDatesFor(integration.id, coveredDates, requestId);
        if (!eligibleDates.size) {
          releaseRangeDates(integration.id, coveredDates, requestId, false);
          return;
        }
        const returnedIds = new Set<string>();
        const uniqueEntries = entries.filter((entry) => {
          if (returnedIds.has(entry.id))
            return false;
          returnedIds.add(entry.id);
          return true;
        });
        const applyEntries = uniqueEntries.filter(entry =>
          eligibleDates.has(entry.date) && canApplyMealId(integration.id, entry.id, requestId),
        );
        const applyIds = new Set(applyEntries.map(entry => entry.id));
        const retained = (rangeMeals.value[integration.id] ?? []).filter(item =>
          !eligibleDates.has(item.date) && !applyIds.has(item.id),
        );
        const inWindow = (entry: MealPlanEntry) =>
          entry.date >= syncWindow.start && entry.date <= syncWindow.end;
        setRangeMeals(integration.id, [...retained, ...applyEntries.filter(entry => !inWindow(entry))]);
        claimRangeIds(integration.id, [...applyIds], requestId);
        markDatesCovered(integration.id, [...eligibleDates], requestId);
        releaseRangeDates(integration.id, coveredDates, requestId, false);

        const ownedInWindow = new Set(
          [...eligibleDates].filter(date => date >= syncWindow.start && date <= syncWindow.end),
        );
        if (ownedInWindow.size || applyIds.size) {
          setCachedIntegrationData(
            "meal",
            integration.id,
            [
              ...getCachedMeals(integration.id).filter(entry =>
                !ownedInWindow.has(entry.date) && !applyIds.has(entry.id),
              ),
              ...applyEntries.filter(inWindow),
            ],
          );
        }
      }
      catch (err) {
        hadFailure = true;
        clearRangeMarker(rangeKey, requestId);
        releaseRangeDates(integration.id, coveredDates, requestId, true);
        retryRanges.push(...clearCompletedMarkersForUncoveredDates(integration.id, coveredDates));
        setRangeError(
          startDate,
          endDate,
          getErrorMessage(err, `Failed to load meals for ${getIntegrationLabel(integration.id)}`),
        );
        consola.error(`Use Meal Plans: Failed to load meals for ${getIntegrationLabel(integration.id)}:`, err);
      }
      finally {
        finishRangeRead(requestId);
      }
    }));
    if (!hadFailure && !stale)
      clearRangeError(startDate, endDate);
    if (stale) {
      await ensureRange(start, end);
    }
    else if (retryRanges.length) {
      const uniqueRetries = new Map(retryRanges.map(range => [`${range.start}:${range.end}`, range]));
      await Promise.all([...uniqueRetries.values()].map(({ start: retryStart, end: retryEnd }) =>
        ensureRange(new Date(`${retryStart}T12:00:00`), new Date(`${retryEnd}T12:00:00`)),
      ));
    }
  }

  async function retryRangeLoad(start: Date, end: Date) {
    const startDate = formatLocalDateKey(start);
    const endDate = formatLocalDateKey(end);
    const markers = new Set(
      mealIntegrations.value.map(integration => `${integration.id}:${startDate}:${endDate}`),
    );
    fetchedRanges.value = Object.fromEntries(
      Object.entries(fetchedRanges.value).filter(([key]) => !markers.has(key)),
    );
    clearRangeError(startDate, endDate);
    await ensureRange(start, end);
  }

  async function createMeal(integrationId: string, input: MealPlanInput): Promise<MealPlanEntry> {
    const service = getMealService(integrationId);
    const createMealPlan = service.createMealPlan?.bind(service);
    if (!createMealPlan)
      throw new Error("This integration does not support adding meals");
    return runMealMutation(async () => {
      const created = await createMealPlan(input);
      upsertLocal(created);
      syncInBackground(integrationId);
      return created;
    });
  }

  async function updateMeal(entry: MealPlanEntry, input: MealPlanInput): Promise<MealPlanEntry> {
    const service = getMealService(entry.integrationId);
    const updateMealPlan = service.updateMealPlan?.bind(service);
    if (!updateMealPlan)
      throw new Error("This integration does not support editing meals");

    return runMealMutation(async () => {
      upsertLocal({
        ...entry,
        date: input.date,
        entryType: input.entryType,
        title: input.title || entry.title,
        text: input.text,
        recipe: input.recipeId === entry.recipe?.id ? entry.recipe : null,
      });

      try {
        const updated = await updateMealPlan(entry, input);
        upsertLocal(updated);
        syncInBackground(entry.integrationId);
        return updated;
      }
      catch (err) {
        upsertLocal(entry);
        throw err;
      }
    });
  }

  async function deleteMeal(entry: MealPlanEntry): Promise<void> {
    const service = getMealService(entry.integrationId);
    const deleteMealPlan = service.deleteMealPlan?.bind(service);
    if (!deleteMealPlan)
      throw new Error("This integration does not support deleting meals");

    await runMealMutation(async () => {
      removeLocal(entry);

      try {
        await deleteMealPlan(entry.id);
        syncInBackground(entry.integrationId);
      }
      catch (err) {
        upsertLocal(entry);
        throw err;
      }
    });
  }

  async function searchRecipes(integrationId: string, query: string): Promise<MealRecipeSummary[]> {
    return await getMealService(integrationId).searchRecipes?.(query) ?? [];
  }

  async function getRandomRecipe(integrationId: string): Promise<MealRecipeSummary | null> {
    return await getMealService(integrationId).getRandomRecipe?.() ?? null;
  }

  async function getRecipe(integrationId: string, slug: string): Promise<MealRecipe | null> {
    if (isDemoMode())
      return getDemoRecipe(slug);
    return await getMealService(integrationId).getRecipe?.(slug) ?? null;
  }

  async function getShoppingListOptions(integrationId: string): Promise<MealShoppingListOption[]> {
    return await getMealService(integrationId).getShoppingListOptions?.() ?? [];
  }

  async function addRecipeToShoppingList(
    integrationId: string,
    listId: string,
    recipeId: string,
    ingredients?: MealRecipeIngredient[],
  ) {
    const service = getMealService(integrationId);
    if (!service.addRecipeToShoppingList)
      throw new Error("This integration does not support adding ingredients to a shopping list");
    await service.addRecipeToShoppingList(listId, recipeId, ingredients);

    const mealIntegration = mealIntegrations.value.find(integration => integration.id === integrationId);
    if (mealIntegration?.types.includes("shopping"))
      syncInBackground(integrationId);
  }

  return {
    mealIntegrations,
    hasMealIntegrations,
    meals,
    mealsByEventId,
    hasMealCapability,
    trackMealRange,
    ensureRange,
    getRangeLoadError,
    retryRangeLoad,
    createMeal,
    updateMeal,
    deleteMeal,
    searchRecipes,
    getRandomRecipe,
    getRecipe,
    getShoppingListOptions,
    addRecipeToShoppingList,
  };
}
