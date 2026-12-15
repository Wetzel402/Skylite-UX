<script setup lang="ts">
import type { CalendarView } from "~/types/calendar";
import type { MealPlanEntry } from "~/types/integrations";

import { mealEntryDisplayNote, mealEntryDisplayTitle } from "~/composables/useMealPlans";
import { MEAL_ENTRY_TYPE_OPTIONS } from "~/types/ui";

const props = withDefaults(defineProps<{
  entry: MealPlanEntry;
  view: CalendarView;
  compact?: boolean;
  canViewRecipe?: boolean;
}>(), {
  compact: false,
  canViewRecipe: true,
});

const emit = defineEmits<{
  (e: "click", mouseEvent: MouseEvent): void;
  (e: "viewRecipe", entry: MealPlanEntry): void;
}>();

const imageFailed = ref(false);
const typeOption = computed(() => MEAL_ENTRY_TYPE_OPTIONS[props.entry.entryType] ?? MEAL_ENTRY_TYPE_OPTIONS.dinner);
const isDetailed = computed(() => props.view === "day" || props.view === "agenda");
const showRecipeAction = computed(() => isDetailed.value && !!props.entry.recipe && props.canViewRecipe);
const displayTitle = computed(() => mealEntryDisplayTitle(props.entry));
const displayNote = computed(() => mealEntryDisplayNote(props.entry));
const imageUrl = computed(() => imageFailed.value ? null : props.entry.recipe?.imageUrl ?? null);

watch(() => props.entry.recipe?.imageUrl, () => {
  imageFailed.value = false;
});
</script>

<template>
  <div
    class="flex h-full w-full min-w-0 items-center rounded border-l-4 text-default"
    :class="[
      typeOption.accentClass,
      compact ? 'gap-1 px-1 py-0.5' : isDetailed ? 'gap-3 p-3' : 'gap-2 p-1.5',
    ]"
  >
    <button
      type="button"
      class="flex min-w-0 flex-1 items-center text-left transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
      :class="[
        compact || view === 'month' ? 'gap-1' : isDetailed ? 'gap-3' : 'gap-2',
        { 'w-full': !showRecipeAction },
      ]"
      :aria-label="`${typeOption.label}: ${displayTitle}`"
      @click="emit('click', $event)"
    >
      <template v-if="view === 'month'">
        <UIcon
          :name="typeOption.icon"
          class="shrink-0"
          :class="[typeOption.iconClass, compact ? 'size-3' : 'size-4']"
        />
        <span
          class="truncate"
          :class="compact ? 'text-[11px] leading-tight' : 'text-sm'"
        >
          {{ displayTitle }}
        </span>
      </template>

      <template v-else>
        <div
          class="flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-elevated"
          :class="isDetailed ? 'size-16 sm:size-20' : 'size-12'"
        >
          <img
            v-if="imageUrl"
            :src="imageUrl"
            :alt="entry.recipe?.name ?? entry.title"
            class="size-full object-cover"
            loading="lazy"
            @error="imageFailed = true"
          >
          <UIcon
            v-else
            :name="typeOption.icon"
            :class="[typeOption.iconClass, isDetailed ? 'size-8' : 'size-6']"
          />
        </div>
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            class="flex items-center gap-1 font-medium uppercase tracking-wide"
            :class="[typeOption.iconClass, isDetailed ? 'text-xs' : 'text-[10px]']"
          >
            <UIcon :name="typeOption.icon" class="size-3 shrink-0" />
            {{ typeOption.label }}
          </span>
          <span
            class="font-medium"
            :class="isDetailed ? 'text-base line-clamp-2' : 'text-sm truncate'"
          >
            {{ displayTitle }}
          </span>
          <template v-if="isDetailed">
            <span
              v-if="entry.recipe?.totalTime"
              class="flex items-center gap-1 text-xs text-muted"
            >
              <UIcon name="i-lucide-clock" class="size-3 shrink-0" />
              {{ entry.recipe.totalTime }}
            </span>
            <span v-if="displayNote" class="line-clamp-2 text-xs text-muted">
              {{ displayNote }}
            </span>
          </template>
        </div>
      </template>
    </button>
    <UButton
      v-if="showRecipeAction"
      icon="i-lucide-chef-hat"
      color="neutral"
      variant="soft"
      size="xl"
      class="shrink-0"
      :ui="{ leadingIcon: 'size-8' }"
      :aria-label="`View recipe for ${displayTitle}`"
      @click="emit('viewRecipe', entry)"
    />
  </div>
</template>
