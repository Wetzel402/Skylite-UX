<script setup lang="ts">
import type { DateValue } from "@internationalized/date";

import { CalendarDate, parseDate } from "@internationalized/date";
import { watchDebounced } from "@vueuse/core";
import { consola } from "consola";

import type { Integration } from "~/types/database";
import type { MealEntryType, MealPlanEntry, MealPlanInput, MealRecipeSummary } from "~/types/integrations";

import { createRequestGeneration, useMealPlans } from "~/composables/useMealPlans";
import { getAppTimezone } from "~/lib/appTimezone";
import { MEAL_ENTRY_TYPES } from "~/types/integrations";
import { MEAL_ENTRY_TYPE_OPTIONS } from "~/types/ui";

const props = withDefaults(defineProps<{
  isOpen: boolean;
  entry: MealPlanEntry | null;
  defaultDate: string;
  integrations: Integration[];
  saving?: boolean;
}>(), {
  saving: false,
});

const emit = defineEmits<{
  (e: "close"): void;
  (e: "save", payload: { integrationId: string; input: MealPlanInput }): void;
  (e: "delete", entry: MealPlanEntry): void;
  (e: "viewRecipe", entry: MealPlanEntry): void;
}>();

const { isWideLandscape, dialogPanelClass, dialogBarClass, fullscreenDialogClass } = useAppLayout();
const { searchRecipes, getRandomRecipe, hasMealCapability } = useMealPlans();
const plannerFieldId = useId();
const dateLabelId = useId();
const dateValueId = useId();
const mealFieldId = useId();
const recipeFieldId = useId();
const titleFieldId = useId();
const noteFieldId = useId();

const entryTypeItems = MEAL_ENTRY_TYPES.map(value => ({
  value,
  label: MEAL_ENTRY_TYPE_OPTIONS[value].label,
  icon: MEAL_ENTRY_TYPE_OPTIONS[value].icon,
}));
const searchRequests = createRequestGeneration();
const randomRequests = createRequestGeneration();

const integrationId = ref("");
const mealDate = shallowRef<CalendarDate>(parseDate(props.defaultDate));
const entryType = ref<MealEntryType>("dinner");
const title = ref("");
const note = ref("");
const selectedRecipe = ref<MealRecipeSummary | null>(null);
const searchTerm = ref("");
const searchResults = ref<MealRecipeSummary[]>([]);
const isSearching = ref(false);
const searchError = ref<string | null>(null);
const isPickingRandom = ref(false);
const error = ref<string | null>(null);

const panelClass = computed(() => dialogPanelClass("w-[min(480px,calc(100vw-1rem))]"));
const isFullscreen = computed(() => panelClass.value === fullscreenDialogClass);
const dialogTitle = computed(() => props.entry ? "Edit Meal" : "Add Meal");
const modalUi = computed(() => ({
  content: isFullscreen.value ? fullscreenDialogClass : `${panelClass.value} max-w-none`,
  header: `shrink-0 justify-between border-b border-default ${dialogBarClass.value}`,
  body: `flex-1 min-h-0 overflow-y-auto p-4 ${isWideLandscape.value ? "grid grid-cols-2 gap-6 items-start" : "space-y-6"}`,
  footer: `shrink-0 justify-between border-t border-default ${dialogBarClass.value}`,
  title: "text-base font-semibold leading-6",
  close: "static",
}));
const canSearch = computed(() => hasMealCapability(integrationId.value, "search_recipes"));
const canPickRandom = computed(() => hasMealCapability(integrationId.value, "random_recipes"));
const canViewRecipe = computed(() => hasMealCapability(integrationId.value, "view_recipes"));
const canSave = computed(() => !props.entry || hasMealCapability(props.entry.integrationId, "edit_meals"));
const canDelete = computed(() => !!props.entry && hasMealCapability(props.entry.integrationId, "delete_meals"));
const showRecipePicker = computed(() => canSearch.value || canPickRandom.value || !!selectedRecipe.value);
const integrationItems = computed(() =>
  props.integrations.map(integration => ({ value: integration.id, label: integration.name })),
);
const candidateRecipes = computed(() => {
  const recipes = [...searchResults.value];
  if (selectedRecipe.value && !recipes.some(recipe => recipe.id === selectedRecipe.value?.id))
    recipes.unshift(selectedRecipe.value);
  return recipes;
});
const recipeItems = computed(() =>
  candidateRecipes.value.map(recipe => ({
    id: recipe.id,
    label: recipe.name,
    avatar: recipe.imageUrl ? { src: recipe.imageUrl, alt: recipe.name } : undefined,
    icon: recipe.imageUrl ? undefined : "i-lucide-chef-hat",
  })),
);
const selectedRecipeId = computed({
  get: () => selectedRecipe.value?.id,
  set: (id: string | undefined) => {
    selectRecipe(candidateRecipes.value.find(recipe => recipe.id === id) ?? null);
  },
});

watch(() => [props.isOpen, props.entry], () => {
  if (props.isOpen)
    resetForm();
}, { immediate: true });

watch([searchTerm, integrationId], () => {
  searchRequests.invalidate();
  searchResults.value = [];
  searchError.value = null;
  isSearching.value = false;
});

watchDebounced([searchTerm, integrationId], async ([query, id]) => {
  if (!props.isOpen || !id || !query.trim() || !canSearch.value) {
    searchResults.value = [];
    searchError.value = null;
    return;
  }
  const requestId = searchRequests.next();
  const requestIntegrationId = id;
  const trimmedQuery = query.trim();
  isSearching.value = true;
  searchError.value = null;
  try {
    const results = await searchRecipes(requestIntegrationId, trimmedQuery);
    if (
      !searchRequests.isCurrent(requestId)
      || !props.isOpen
      || searchTerm.value.trim() !== trimmedQuery
      || integrationId.value !== requestIntegrationId
    ) {
      return;
    }
    searchResults.value = results;
    searchError.value = null;
  }
  catch (err) {
    if (
      !searchRequests.isCurrent(requestId)
      || !props.isOpen
      || searchTerm.value.trim() !== trimmedQuery
      || integrationId.value !== requestIntegrationId
    ) {
      return;
    }
    consola.warn("Meal Entry Dialog: Recipe search failed:", err);
    searchResults.value = [];
    searchError.value = "Couldn't search recipes";
  }
  finally {
    if (searchRequests.isCurrent(requestId))
      isSearching.value = false;
  }
}, { debounce: 300 });

function selectRecipe(recipe: MealRecipeSummary | null) {
  randomRequests.invalidate();
  isPickingRandom.value = false;
  selectedRecipe.value = recipe;
  if (recipe)
    title.value = "";
}

async function pickRandomRecipe() {
  if (!integrationId.value)
    return;
  const requestId = randomRequests.next();
  const requestIntegrationId = integrationId.value;
  isPickingRandom.value = true;
  error.value = null;
  try {
    const recipe = await getRandomRecipe(requestIntegrationId);
    if (!randomRequests.isCurrent(requestId) || integrationId.value !== requestIntegrationId)
      return;
    if (recipe)
      selectRecipe(recipe);
    else
      error.value = "No recipes found";
  }
  catch (err) {
    if (!randomRequests.isCurrent(requestId))
      return;
    consola.warn("Meal Entry Dialog: Random recipe failed:", err);
    error.value = "Couldn't pick a random recipe";
  }
  finally {
    if (randomRequests.isCurrent(requestId))
      isPickingRandom.value = false;
  }
}

function setMealDate(value: DateValue | null) {
  if (value)
    mealDate.value = new CalendarDate(value.year, value.month, value.day);
}

function resetForm() {
  const entry = props.entry;
  integrationId.value = entry?.integrationId ?? props.integrations[0]?.id ?? "";
  mealDate.value = parseDate(entry?.date ?? props.defaultDate);
  entryType.value = entry?.entryType ?? "dinner";
  selectedRecipe.value = entry?.recipe ?? null;
  title.value = entry && !entry.recipe ? entry.title : "";
  note.value = entry?.text ?? "";
  searchTerm.value = "";
  searchResults.value = [];
  searchError.value = null;
  error.value = null;
  searchRequests.invalidate();
  isSearching.value = false;
  randomRequests.invalidate();
  isPickingRandom.value = false;
}

function onIntegrationChange(id: string) {
  if (id === integrationId.value)
    return;
  integrationId.value = id;
  selectedRecipe.value = null;
  searchTerm.value = "";
  searchResults.value = [];
  searchError.value = null;
  searchRequests.invalidate();
  isSearching.value = false;
  randomRequests.invalidate();
  isPickingRandom.value = false;
}

function handleOpenChange(open: boolean) {
  if (!open)
    emit("close");
}

function handleSave() {
  const trimmedTitle = title.value.trim();
  if (!integrationId.value) {
    error.value = "Select a meal planner";
    return;
  }
  if (!selectedRecipe.value && !trimmedTitle) {
    error.value = "Choose a recipe or enter a title";
    return;
  }

  emit("save", {
    integrationId: integrationId.value,
    input: {
      date: mealDate.value.toString(),
      entryType: entryType.value,
      title: selectedRecipe.value ? "" : trimmedTitle,
      text: note.value.trim(),
      recipeId: selectedRecipe.value?.id ?? null,
    },
  });
}
</script>

<template>
  <UModal
    :open="isOpen"
    :title="dialogTitle"
    :fullscreen="isFullscreen"
    :portal="false"
    :ui="modalUi"
    @update:open="handleOpenChange"
  >
    <template #close>
      <UButton
        color="neutral"
        variant="ghost"
        icon="i-lucide-x"
        class="-my-1"
        aria-label="Close dialog"
      />
    </template>
    <template #body>
      <div
        v-if="error"
        class="bg-error/10 text-error rounded-md px-3 py-2 text-sm"
        :class="{ 'col-span-2': isWideLandscape }"
      >
        {{ error }}
      </div>

      <div
        v-if="!entry && integrations.length > 1"
        class="min-w-0 space-y-2"
        :class="{ 'col-span-2': isWideLandscape }"
      >
        <label
          :for="plannerFieldId"
          class="block text-sm font-medium text-highlighted"
        >Meal planner</label>
        <USelect
          :id="plannerFieldId"
          :model-value="integrationId"
          :items="integrationItems"
          class="w-full"
          @update:model-value="onIntegrationChange"
        />
      </div>

      <div class="min-w-0 flex gap-4">
        <div class="w-1/2 space-y-2">
          <label
            :id="dateLabelId"
            class="flex h-10 items-center text-sm font-medium text-highlighted"
          >Date</label>
          <div class="flex h-10 items-center">
            <UPopover>
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-calendar"
                class="w-full justify-between"
                :aria-labelledby="`${dateLabelId} ${dateValueId}`"
              >
                <span :id="dateValueId">
                  <NuxtTime
                    :datetime="mealDate.toDate(getAppTimezone())"
                    :time-zone="getAppTimezone()"
                    year="numeric"
                    month="short"
                    day="numeric"
                  />
                </span>
              </UButton>
              <template #content>
                <GlobalDatePicker
                  :model-value="mealDate"
                  @update:model-value="setMealDate"
                />
              </template>
            </UPopover>
          </div>
        </div>
        <div class="w-1/2 space-y-2">
          <label
            :for="mealFieldId"
            class="flex h-10 items-center text-sm font-medium text-highlighted"
          >Meal</label>
          <div class="flex h-10 items-center">
            <USelect
              :id="mealFieldId"
              v-model="entryType"
              :items="entryTypeItems"
              :icon="MEAL_ENTRY_TYPE_OPTIONS[entryType].icon"
              class="w-full"
            />
          </div>
        </div>
      </div>

      <div
        v-if="showRecipePicker"
        class="min-w-0 grid grid-cols-[1fr_auto] grid-rows-[2.5rem_2.5rem] items-center gap-x-2 gap-y-2"
      >
        <label
          :for="recipeFieldId"
          class="text-sm font-medium text-highlighted"
        >Recipe</label>
        <UButton
          v-if="canViewRecipe && entry?.recipe && selectedRecipe?.id === entry.recipe.id"
          color="neutral"
          variant="outline"
          size="xl"
          icon="i-lucide-chef-hat"
          aria-label="View recipe"
          @click="emit('viewRecipe', entry)"
        />
        <span v-else />
        <UInputMenu
          :id="recipeFieldId"
          v-model="selectedRecipeId"
          v-model:search-term="searchTerm"
          :items="recipeItems"
          value-key="id"
          :loading="isSearching"
          :disabled="!canSearch"
          ignore-filter
          clear
          placeholder="Search recipes"
          icon="i-lucide-search"
          class="min-w-0 w-full"
        />
        <UButton
          v-if="canPickRandom"
          color="neutral"
          variant="outline"
          size="xl"
          icon="i-lucide-dices"
          aria-label="Pick a random recipe"
          :loading="isPickingRandom"
          :disabled="!integrationId"
          @click="pickRandomRecipe"
        />
        <span v-else />
      </div>

      <div
        v-if="searchError"
        class="bg-error/10 text-error rounded-md px-3 py-2 text-sm"
        :class="{ 'col-span-2': isWideLandscape }"
      >
        {{ searchError }}
      </div>

      <template v-if="!selectedRecipe">
        <USeparator
          v-if="showRecipePicker"
          label="OR"
          :class="{ 'col-span-2': isWideLandscape }"
        />

        <div class="min-w-0 space-y-2">
          <label
            :for="titleFieldId"
            class="block text-sm font-medium text-highlighted"
          >Title</label>
          <UInput
            :id="titleFieldId"
            v-model="title"
            placeholder="e.g. Leftovers or Eating out"
            class="w-full"
            :ui="{ base: 'w-full' }"
          />
        </div>
      </template>

      <div
        class="min-w-0 space-y-2"
        :class="{ 'col-span-2': isWideLandscape }"
      >
        <label
          :for="noteFieldId"
          class="block text-sm font-medium text-highlighted"
        >Note</label>
        <UTextarea
          :id="noteFieldId"
          v-model="note"
          placeholder="Optional note"
          :rows="2"
          class="w-full"
          :ui="{ base: 'w-full' }"
        />
      </div>
    </template>

    <template #footer>
      <UButton
        v-if="entry && canDelete"
        color="error"
        variant="ghost"
        icon="i-lucide-trash"
        :disabled="saving"
        @click="emit('delete', entry)"
      >
        Remove
      </UButton>
      <div class="flex gap-2" :class="{ 'ml-auto': !canDelete }">
        <UButton
          color="neutral"
          variant="ghost"
          @click="emit('close')"
        >
          Cancel
        </UButton>
        <UButton
          v-if="canSave"
          color="primary"
          :loading="saving"
          @click="handleSave"
        >
          {{ entry ? "Update Meal" : "Add Meal" }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
