<script setup lang="ts">
import { useStorage } from "@vueuse/core";
import { consola } from "consola";

import type { MealRecipe, MealShoppingListOption } from "~/types/integrations";

import { useAlertToast } from "~/composables/useAlertToast";
import { createRequestGeneration, pickDefaultShoppingListId, useMealPlans } from "~/composables/useMealPlans";

const props = defineProps<{
  isOpen: boolean;
  integrationId: string;
  recipe: MealRecipe;
}>();

const emit = defineEmits<{
  (e: "close"): void;
}>();

const { dialogPanelClass, dialogBarClass, fullscreenDialogClass } = useAppLayout();
const { getShoppingListOptions, addRecipeToShoppingList } = useMealPlans();
const { showError, showSuccess } = useAlertToast();

const listRequests = createRequestGeneration();
const lastUsedListIds = useStorage<Record<string, string>>("skylite-meal-ingredients-last-list", {}, undefined, { flush: "sync" });

const shoppingLists = ref<MealShoppingListOption[]>([]);
const selectedListId = ref<string | undefined>(undefined);
const selectedListIntegrationId = ref<string | undefined>(undefined);
const selectedIngredientIds = ref<string[]>([]);
const isLoadingLists = ref(false);
const isAdding = ref(false);
const listError = ref<string | null>(null);

watch(selectedListId, (listId) => {
  if (listId)
    selectedListIntegrationId.value = props.integrationId;
});

const panelClass = computed(() => dialogPanelClass("w-[min(480px,calc(100vw-1rem))]"));
const isFullscreen = computed(() => panelClass.value === fullscreenDialogClass);
const shoppingListItems = computed(() =>
  shoppingLists.value.map(list => ({ value: list.id, label: list.name })),
);
const selectedIngredients = computed(() =>
  props.recipe.ingredients.filter(ingredient => selectedIngredientIds.value.includes(ingredient.id)),
);
const modalUi = computed(() => ({
  overlay: "z-[110]",
  content: isFullscreen.value
    ? `${fullscreenDialogClass} z-[110]`
    : `${panelClass.value} max-w-none z-[110]`,
  header: `shrink-0 justify-between gap-2 border-b border-default ${dialogBarClass.value}`,
  body: "flex-1 min-h-0 overflow-y-auto p-4 space-y-4",
  footer: `shrink-0 justify-between gap-2 border-t border-default ${dialogBarClass.value}`,
  title: "truncate text-base font-semibold leading-6",
  close: "static",
}));

watch(() => [props.isOpen, props.integrationId, props.recipe.id], ([isOpen]) => {
  if (!isOpen)
    return;
  isAdding.value = false;
  checkAll();
  loadShoppingLists();
}, { immediate: true });

function checkAll() {
  selectedIngredientIds.value = props.recipe.ingredients.map(ingredient => ingredient.id);
}

function checkNone() {
  selectedIngredientIds.value = [];
}

async function loadShoppingLists() {
  const requestId = listRequests.next();
  const integrationId = props.integrationId;
  const recipeId = props.recipe.id;
  const previousSelectedId = selectedListId.value;
  const previousSelectedIntegrationId = selectedListIntegrationId.value;
  isLoadingLists.value = true;
  listError.value = null;
  shoppingLists.value = [];
  selectedListId.value = undefined;
  try {
    const lists = await getShoppingListOptions(integrationId);
    if (!listRequests.isCurrent(requestId) || props.integrationId !== integrationId || props.recipe.id !== recipeId || !props.isOpen)
      return;
    shoppingLists.value = lists;
    selectedListId.value = pickDefaultShoppingListId(lists, [
      previousSelectedIntegrationId === integrationId ? previousSelectedId : undefined,
      lastUsedListIds.value[integrationId],
    ]);
    selectedListIntegrationId.value = integrationId;
    if (!lists.length)
      listError.value = "No shopping lists found";
  }
  catch (err) {
    if (!listRequests.isCurrent(requestId) || !props.isOpen)
      return;
    consola.warn("Meal Ingredients To List Dialog: Failed to load shopping lists:", err);
    listError.value = "Failed to load shopping lists";
  }
  finally {
    if (listRequests.isCurrent(requestId))
      isLoadingLists.value = false;
  }
}

function handleOpenChange(open: boolean) {
  if (!open)
    emit("close");
}

async function handleAdd() {
  const listId = selectedListId.value;
  const ingredients = selectedIngredients.value;
  const integrationId = props.integrationId;
  if (!listId || !ingredients.length || isAdding.value)
    return;
  const listName = shoppingLists.value.find(list => list.id === listId)?.name ?? "shopping list";
  const count = ingredients.length;
  isAdding.value = true;
  try {
    await addRecipeToShoppingList(integrationId, listId, props.recipe.id, ingredients);
    const nextLastUsedListIds = { ...lastUsedListIds.value, [integrationId]: listId };
    lastUsedListIds.value = nextLastUsedListIds;
    if (import.meta.client)
      localStorage.setItem("skylite-meal-ingredients-last-list", JSON.stringify(nextLastUsedListIds));
    if (!props.isOpen)
      return;
    showSuccess("Ingredients added", `Added ${count} ${count === 1 ? "ingredient" : "ingredients"} to ${listName}`);
    emit("close");
  }
  catch (err) {
    if (!props.isOpen)
      return;
    showError("Failed to add ingredients", err instanceof Error ? err.message : undefined);
  }
  finally {
    isAdding.value = false;
  }
}
</script>

<template>
  <UModal
    :open="isOpen"
    title="Add to Shopping List"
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
      <div class="space-y-2">
        <USelect
          v-model="selectedListId"
          :items="shoppingListItems"
          :loading="isLoadingLists"
          :disabled="isLoadingLists || !shoppingLists.length"
          icon="i-lucide-shopping-cart"
          placeholder="Select a shopping list"
          class="w-full"
          aria-label="Shopping list"
          :ui="{ content: 'z-[120]' }"
        />
        <p v-if="listError" class="text-sm text-error">
          {{ listError }}
        </p>
      </div>

      <MealIngredientChecklist
        v-model="selectedIngredientIds"
        :ingredients="recipe.ingredients"
      />
    </template>

    <template #footer>
      <div class="flex gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-check-check"
          @click="checkAll"
        >
          Check all
        </UButton>
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          @click="checkNone"
        >
          Check none
        </UButton>
      </div>
      <UButton
        color="primary"
        icon="i-lucide-list-plus"
        :loading="isAdding"
        :disabled="isAdding || isLoadingLists || !selectedListId || !selectedIngredients.length"
        @click="handleAdd"
      >
        Add {{ selectedIngredients.length }}
      </UButton>
    </template>
  </UModal>
</template>
