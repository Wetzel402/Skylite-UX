<script setup lang="ts">
import type { MealRecipeIngredient } from "~/types/integrations";

const props = defineProps<{
  ingredients: MealRecipeIngredient[];
  strikeChecked?: boolean;
}>();

const checked = defineModel<string[]>({ required: true });

function toggle(id: string, value: boolean | "indeterminate") {
  checked.value = value === true
    ? [...checked.value, id]
    : checked.value.filter(item => item !== id);
}
</script>

<template>
  <ul class="space-y-2">
    <li v-for="ingredient in props.ingredients" :key="ingredient.id">
      <p v-if="ingredient.title" class="mt-3 mb-1 text-sm font-semibold text-highlighted">
        {{ ingredient.title }}
      </p>
      <UCheckbox
        :model-value="checked.includes(ingredient.id)"
        :label="ingredient.text"
        size="lg"
        :ui="{ label: strikeChecked && checked.includes(ingredient.id) ? 'line-through text-muted' : '' }"
        @update:model-value="(value) => toggle(ingredient.id, value)"
      />
    </li>
  </ul>
</template>
