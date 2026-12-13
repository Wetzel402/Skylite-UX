<script setup lang="ts">
import { consola } from "consola";

import type { MealPlanEntry, MealRecipe } from "~/types/integrations";

import { createRequestGeneration, useMealPlans } from "~/composables/useMealPlans";

const props = defineProps<{
  entry: MealPlanEntry | null;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "addIngredients", payload: { entry: MealPlanEntry; recipe: MealRecipe }): void;
}>();

const { isWideLandscape, dialogBarClass, fullscreenDialogClass } = useAppLayout();
const { getRecipe, hasMealCapability } = useMealPlans();

const loadRequests = createRequestGeneration();

const recipe = ref<MealRecipe | null>(null);
const isLoading = ref(false);
const loadError = ref<string | null>(null);
const checkedIngredients = ref<string[]>([]);
const checkedSteps = ref<string[]>([]);
const imageFailed = ref(false);

const canAddToShopping = computed(() => !!props.entry && hasMealCapability(props.entry.integrationId, "add_to_shopping"));
const dialogTitle = computed(() =>
  recipe.value?.name ?? props.entry?.recipe?.name ?? props.entry?.title ?? "Recipe",
);
const modalUi = computed(() => ({
  content: `${fullscreenDialogClass} z-[100]`,
  header: `shrink-0 justify-between gap-2 border-b border-default ${dialogBarClass.value}`,
  body: "flex-1 min-h-0 overflow-y-auto p-4",
  footer: `shrink-0 justify-end border-t border-default ${dialogBarClass.value}`,
  title: "truncate text-base font-semibold leading-6",
  close: "static",
}));
const recipeDetails = computed(() => {
  if (!recipe.value)
    return [];
  return [
    { icon: "i-lucide-users", label: "Servings", value: recipe.value.servings },
    { icon: "i-lucide-timer", label: "Prep", value: recipe.value.prepTime },
    { icon: "i-lucide-flame", label: "Cook", value: recipe.value.cookTime },
    { icon: "i-lucide-clock", label: "Total", value: recipe.value.totalTime },
  ].filter(detail => detail.value);
});

watch(() => props.entry, (entry) => {
  loadRequests.invalidate();
  recipe.value = null;
  isLoading.value = false;
  loadError.value = null;
  checkedIngredients.value = [];
  checkedSteps.value = [];
  imageFailed.value = false;
  if (entry)
    loadRecipe(entry);
}, { immediate: true });

function toggleStep(id: string) {
  checkedSteps.value = checkedSteps.value.includes(id)
    ? checkedSteps.value.filter(item => item !== id)
    : [...checkedSteps.value, id];
}

async function loadRecipe(entry: MealPlanEntry) {
  if (!entry.recipe)
    return;
  const requestId = loadRequests.next();
  isLoading.value = true;
  loadError.value = null;
  try {
    const loadedRecipe = await getRecipe(entry.integrationId, entry.recipe.slug);
    if (!loadRequests.isCurrent(requestId))
      return;
    recipe.value = loadedRecipe;
    if (!loadedRecipe)
      loadError.value = "Recipe not found";
  }
  catch (err) {
    if (!loadRequests.isCurrent(requestId))
      return;
    consola.error("Meal Recipe Dialog: Failed to load recipe:", err);
    loadError.value = "Failed to load recipe";
  }
  finally {
    if (loadRequests.isCurrent(requestId))
      isLoading.value = false;
  }
}

function handleOpenChange(open: boolean) {
  if (!open)
    emit("close");
}

function openIngredientsDialog() {
  if (!props.entry || !recipe.value)
    return;
  emit("addIngredients", { entry: props.entry, recipe: recipe.value });
}
</script>

<template>
  <UModal
    :open="!!entry"
    :title="dialogTitle"
    fullscreen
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
      <div v-if="isLoading" class="flex items-center justify-center py-12">
        <UIcon name="i-lucide-loader-2" class="size-8 animate-spin text-muted" />
      </div>

      <div
        v-else-if="loadError"
        class="bg-error/10 text-error rounded-md px-3 py-2 text-sm"
      >
        {{ loadError }}
      </div>

      <div v-else-if="recipe" class="space-y-6">
        <div :class="isWideLandscape ? 'flex gap-6 items-start' : 'space-y-4'">
          <img
            v-if="recipe.imageUrl && !imageFailed"
            :src="recipe.imageUrl"
            :alt="recipe.name"
            class="rounded-lg object-cover"
            :class="isWideLandscape ? 'w-1/3 max-w-sm aspect-square' : 'w-full max-h-64'"
            @error="imageFailed = true"
          >
          <div class="min-w-0 flex-1 space-y-3">
            <p v-if="recipe.description" class="whitespace-pre-line text-sm text-muted">
              {{ recipe.description }}
            </p>
            <div v-if="recipeDetails.length" class="flex flex-wrap gap-2">
              <UBadge
                v-for="detail in recipeDetails"
                :key="detail.label"
                color="neutral"
                variant="subtle"
                size="lg"
                :icon="detail.icon"
              >
                {{ detail.label }}: {{ detail.value }}
              </UBadge>
            </div>
          </div>
        </div>

        <div :class="isWideLandscape ? 'grid grid-cols-2 gap-6 items-start' : 'space-y-6'">
          <section v-if="recipe.ingredients.length" class="space-y-3">
            <h4 class="text-sm font-semibold uppercase tracking-wide text-muted">
              Ingredients
            </h4>
            <MealIngredientChecklist
              v-model="checkedIngredients"
              :ingredients="recipe.ingredients"
              strike-checked
            />
          </section>

          <section v-if="recipe.instructions.length" class="space-y-3">
            <h4 class="text-sm font-semibold uppercase tracking-wide text-muted">
              Instructions
            </h4>
            <ol class="space-y-4">
              <li
                v-for="(step, index) in recipe.instructions"
                :key="step.id"
                class="flex gap-3 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                role="checkbox"
                tabindex="0"
                :aria-checked="checkedSteps.includes(step.id)"
                @click="toggleStep(step.id)"
                @keydown.enter.prevent="toggleStep(step.id)"
                @keydown.space.prevent="toggleStep(step.id)"
              >
                <span class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                  {{ index + 1 }}
                </span>
                <div
                  class="min-w-0 space-y-1"
                  :class="{ 'line-through text-muted': checkedSteps.includes(step.id) }"
                >
                  <p
                    v-if="step.title"
                    class="text-sm font-semibold"
                    :class="checkedSteps.includes(step.id) ? 'text-muted' : 'text-highlighted'"
                  >
                    {{ step.title }}
                  </p>
                  <p class="whitespace-pre-line text-sm">
                    {{ step.text }}
                  </p>
                </div>
              </li>
            </ol>
          </section>
        </div>
      </div>
    </template>

    <template
      v-if="canAddToShopping && recipe?.ingredients.length"
      #footer
    >
      <UButton
        color="primary"
        icon="i-lucide-list-plus"
        @click="openIngredientsDialog"
      >
        Add ingredients to list
      </UButton>
    </template>
  </UModal>
</template>
