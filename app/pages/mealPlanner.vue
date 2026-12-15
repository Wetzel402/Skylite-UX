<script setup lang="ts">
import { parseDate } from "@internationalized/date";
import { createReusableTemplate } from "@vueuse/core";

import type { CalendarEvent, CalendarEventSlotProps } from "~/types/calendar";
import type { MealPlanEntry, MealPlanInput, MealRecipe } from "~/types/integrations";

import { useAlertToast } from "~/composables/useAlertToast";
import { useCalendar } from "~/composables/useCalendar";
import { mealEntryToCalendarEvent, useMealPlans } from "~/composables/useMealPlans";
import { useStableDate } from "~/composables/useStableDate";
import { formatAppDateKey, fromAppCalendarDate } from "~/lib/appTimezone";
import { isCalendarView } from "~/types/calendar";

const { pageHeaderClass } = useAppLayout();
const { mealPlannerView, setMealPlannerView } = useViewPreferences();
const { showError } = useAlertToast();
const { getStableDate } = useStableDate();
const { useCalendarNavigation } = useCalendar();
const {
  mealIntegrations,
  hasMealIntegrations,
  mealsByEventId,
  hasMealCapability,
  trackMealRange,
  getRangeLoadError,
  retryRangeLoad,
  createMeal,
  updateMeal,
  deleteMeal,
} = useMealPlans();
const route = useRoute();
const router = useRouter();
const [DefineMealItem, ReuseMealItem] = createReusableTemplate<CalendarEventSlotProps<MouseEvent>>();

function parseLinkedAppDate(value: string) {
  try {
    return fromAppCalendarDate(parseDate(value));
  }
  catch {
    return null;
  }
}

const linkedDate = typeof route.query.date === "string"
  ? parseLinkedAppDate(route.query.date)
  : null;
const linkedView = isCalendarView(route.query.view) ? route.query.view : null;

const isEntryDialogOpen = ref(false);
const isSaving = ref(false);
const selectedEntry = ref<MealPlanEntry | null>(null);
const newEntryDate = ref(formatAppDateKey(getStableDate()));
const recipeEntry = ref<MealPlanEntry | null>(null);
const ingredientsDialog = ref<{
  integrationId: string;
  recipe: MealRecipe;
} | null>(null);
const editorSession = ref(0);
const saveGeneration = ref(0);
const isRetryingRange = ref(false);

const {
  currentDate,
  view,
  setView,
  handlePrevious,
  handleNext,
  handleToday,
  viewRange,
  monthWeeks,
  agendaDays,
  isCurrentMonth,
} = useCalendarNavigation("meal-current-date", linkedView ?? mealPlannerView.value, {
  initialDate: linkedDate,
  isShortcutBlocked: () => isEntryDialogOpen.value || recipeEntry.value !== null || ingredientsDialog.value !== null,
  onViewChange: setMealPlannerView,
});

watch(mealPlannerView, (v) => {
  if (!linkedView)
    setView(v);
});

const mealsInRange = trackMealRange(viewRange);
const rangeLoadError = computed(() => getRangeLoadError(viewRange.value.start, viewRange.value.end));
const emptyLabel = computed(() => rangeLoadError.value ? "Unable to load meals" : "No meals");
const addableIntegrations = computed(() =>
  mealIntegrations.value.filter(integration => hasMealCapability(integration.id, "add_meals")),
);
const visibleEvents = computed(() => mealsInRange.value.map(mealEntryToCalendarEvent));

onMounted(() => {
  if (route.query.date || route.query.view)
    router.replace({ query: {} });
});

function beginEditorSession() {
  editorSession.value += 1;
  return editorSession.value;
}

async function handleRetryRangeLoad() {
  isRetryingRange.value = true;
  try {
    await retryRangeLoad(viewRange.value.start, viewRange.value.end);
  }
  finally {
    isRetryingRange.value = false;
  }
}

function getEntry(event: CalendarEvent): MealPlanEntry | undefined {
  return mealsByEventId.value.get(event.id);
}

function openEntry(event: CalendarEvent) {
  const entry = getEntry(event);
  if (!entry)
    return;
  beginEditorSession();
  selectedEntry.value = entry;
  isEntryDialogOpen.value = true;
}

function openCreate() {
  beginEditorSession();
  selectedEntry.value = null;
  newEntryDate.value = formatAppDateKey(currentDate.value);
  isEntryDialogOpen.value = true;
}

function closeEntryDialog() {
  beginEditorSession();
  isEntryDialogOpen.value = false;
  selectedEntry.value = null;
}

function openRecipe(entry: MealPlanEntry) {
  isEntryDialogOpen.value = false;
  recipeEntry.value = entry;
}

function openIngredientsDialog(payload: { entry: MealPlanEntry; recipe: MealRecipe }) {
  ingredientsDialog.value = {
    integrationId: payload.entry.integrationId,
    recipe: payload.recipe,
  };
}

async function handleSave(payload: { integrationId: string; input: MealPlanInput }) {
  const session = editorSession.value;
  const entry = selectedEntry.value;
  const token = ++saveGeneration.value;
  isSaving.value = true;
  try {
    if (entry)
      await updateMeal(entry, payload.input);
    else
      await createMeal(payload.integrationId, payload.input);
    if (session === editorSession.value)
      closeEntryDialog();
  }
  catch (err) {
    showError("Failed to save meal", err instanceof Error ? err.message : undefined);
  }
  finally {
    if (token === saveGeneration.value)
      isSaving.value = false;
  }
}

async function handleDelete(entry: MealPlanEntry) {
  const session = editorSession.value;
  const token = ++saveGeneration.value;
  isSaving.value = true;
  try {
    await deleteMeal(entry);
    if (session === editorSession.value)
      closeEntryDialog();
  }
  catch (err) {
    showError("Failed to remove meal", err instanceof Error ? err.message : undefined);
  }
  finally {
    if (token === saveGeneration.value)
      isSaving.value = false;
  }
}
</script>

<template>
  <div>
    <DefineMealItem v-slot="{ event, view: itemView, compact, onClick }">
      <MealPlanItem
        v-if="getEntry(event)"
        :entry="getEntry(event) as MealPlanEntry"
        :view="itemView"
        :compact="compact"
        :can-view-recipe="hasMealCapability((getEntry(event) as MealPlanEntry).integrationId, 'view_recipes')"
        @click="onClick"
        @view-recipe="openRecipe"
      />
    </DefineMealItem>

    <div
      class="flex h-[calc(100dvh_-_2rem_-_var(--app-nav-offset))] w-full flex-col rounded-lg"
    >
      <div
        class="sticky top-0 z-40 bg-default border-b border-default"
        :class="pageHeaderClass"
      >
        <GlobalDateHeader
          :show-navigation="hasMealIntegrations"
          :show-view-selector="hasMealIntegrations"
          :current-date="currentDate"
          :view="view"
          @previous="handlePrevious"
          @next="handleNext"
          @today="handleToday"
          @view-change="setView"
          @date-change="(newDate) => (currentDate = newDate)"
        />
      </div>

      <div
        v-if="!hasMealIntegrations"
        class="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <UIcon name="i-lucide-utensils" class="size-12 text-muted" />
        <h1 class="text-2xl font-bold text-highlighted">
          Meal Planner
        </h1>
        <p class="max-w-md text-muted">
          Add a meal integration in <NuxtLink to="/settings" class="text-primary">
            Settings
          </NuxtLink> to see and plan your meals here.
        </p>
      </div>

      <div v-else class="flex flex-1 flex-col min-h-0 overflow-y-auto">
        <div
          v-if="rangeLoadError"
          class="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-error/10 px-3 py-2 text-sm text-error"
        >
          <span>{{ rangeLoadError }}</span>
          <UButton
            color="error"
            variant="soft"
            size="xs"
            :loading="isRetryingRange"
            @click="handleRetryRangeLoad"
          >
            Retry
          </UButton>
        </div>
        <GlobalMonthView
          v-if="view === 'month'"
          :weeks="monthWeeks"
          :events="visibleEvents"
          :is-current-month="isCurrentMonth"
          :empty-label="emptyLabel"
          @event-click="openEntry"
        >
          <template #event="slotProps">
            <ReuseMealItem v-bind="slotProps" />
          </template>
        </GlobalMonthView>
        <GlobalWeekView
          v-if="view === 'week'"
          :start-date="currentDate"
          :events="visibleEvents"
          :empty-label="emptyLabel"
          item-noun="meal"
          @event-click="openEntry"
        >
          <template #event="slotProps">
            <ReuseMealItem v-bind="slotProps" />
          </template>
        </GlobalWeekView>
        <GlobalDayView
          v-if="view === 'day'"
          :current-date="currentDate"
          :events="visibleEvents"
          :empty-label="emptyLabel"
          @event-click="openEntry"
          @date-select="(date) => (currentDate = date)"
        >
          <template #event="slotProps">
            <ReuseMealItem v-bind="slotProps" />
          </template>
        </GlobalDayView>
        <GlobalAgendaView
          v-if="view === 'agenda'"
          :days="agendaDays"
          :events="visibleEvents"
          :empty-label="emptyLabel"
          item-noun="meal"
          @event-click="openEntry"
        >
          <template #event="slotProps">
            <ReuseMealItem v-bind="slotProps" />
          </template>
        </GlobalAgendaView>
      </div>
    </div>

    <GlobalFloatingActionButton
      v-if="addableIntegrations.length"
      icon="i-lucide-plus"
      label="Add meal"
      color="primary"
      size="lg"
      position="bottom-right"
      @click="openCreate"
    />

    <MealEntryDialog
      :is-open="isEntryDialogOpen"
      :entry="selectedEntry"
      :default-date="newEntryDate"
      :integrations="addableIntegrations"
      :saving="isSaving"
      @close="closeEntryDialog"
      @save="handleSave"
      @delete="handleDelete"
      @view-recipe="openRecipe"
    />

    <MealRecipeDialog
      :entry="recipeEntry"
      @close="recipeEntry = null"
      @add-ingredients="openIngredientsDialog"
    />

    <MealIngredientsToListDialog
      v-if="ingredientsDialog"
      :is-open="!!ingredientsDialog"
      :integration-id="ingredientsDialog.integrationId"
      :recipe="ingredientsDialog.recipe"
      @close="ingredientsDialog = null"
    />
  </div>
</template>
