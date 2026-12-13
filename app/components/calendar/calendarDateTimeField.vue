<script setup lang="ts">
import type { DateValue } from "@internationalized/date";

import { getAppTimezone } from "~/lib/appTimezone";

defineProps<{
  label: string;
  showTime: boolean;
  disabled?: boolean;
}>();

const date = defineModel<DateValue>("date", { required: true });
const hour = defineModel<number>("hour", { required: true });
const minute = defineModel<number>("minute", { required: true });
const period = defineModel<string>("period", { required: true });

const hourOptions = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: String(i + 1) }));
const minuteOptions = Array.from({ length: 12 }, (_, i) => ({ value: i * 5, label: String(i * 5).padStart(2, "0") }));
const periodOptions = [
  { value: "AM", label: "AM" },
  { value: "PM", label: "PM" },
];

function handleDateUpdate(value: DateValue | null) {
  if (value)
    date.value = value;
}
</script>

<template>
  <div class="flex gap-4">
    <div class="w-1/2 space-y-2">
      <label class="block text-sm font-medium text-highlighted">{{ label }} Date</label>
      <UPopover>
        <UButton
          color="neutral"
          variant="subtle"
          icon="i-lucide-calendar"
          class="w-full justify-between"
          :aria-label="`${label} Date`"
          :disabled="disabled"
        >
          <NuxtTime
            v-if="date"
            :datetime="date.toDate(getAppTimezone())"
            :time-zone="getAppTimezone()"
            year="numeric"
            month="short"
            day="numeric"
          />
          <span v-else>Select a date</span>
        </UButton>
        <template #content>
          <GlobalDatePicker
            :model-value="date"
            :disabled="disabled"
            @update:model-value="handleDateUpdate"
          />
        </template>
      </UPopover>
    </div>
    <div v-if="showTime" class="w-1/2 space-y-2">
      <label class="block text-sm font-medium text-highlighted">{{ label }} Time</label>
      <div class="flex gap-2">
        <USelect
          v-model="hour"
          :items="hourOptions"
          option-attribute="label"
          value-attribute="value"
          class="flex-1"
          :ui="{ base: 'flex-1' }"
          :aria-label="`${label} hour`"
          :disabled="disabled"
        />
        <USelect
          v-model="minute"
          :items="minuteOptions"
          option-attribute="label"
          value-attribute="value"
          class="flex-1"
          :ui="{ base: 'flex-1' }"
          :aria-label="`${label} minute`"
          :disabled="disabled"
        />
        <USelect
          v-model="period"
          :items="periodOptions"
          option-attribute="label"
          value-attribute="value"
          class="flex-1"
          :ui="{ base: 'flex-1' }"
          :aria-label="`${label} AM or PM`"
          :disabled="disabled"
        />
      </div>
    </div>
  </div>
</template>
