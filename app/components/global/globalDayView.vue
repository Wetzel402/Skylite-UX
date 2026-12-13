<script setup lang="ts">
import { createReusableTemplate } from "@vueuse/core";

import type { CalendarEvent, CalendarEventSlots } from "~/types/calendar";

import { useCalendar } from "~/composables/useCalendar";
import {
  formatAppDateKey,
  formatAppDayNumeric,
  formatAppInstant,
  isSameAppMonth,
} from "~/lib/appTimezone";

const props = withDefaults(defineProps<{
  currentDate: Date;
  events: CalendarEvent[];
  eventHeight?: number;
  emptyLabel?: string;
}>(), {
  emptyLabel: "No events",
});

const emit = defineEmits<{
  (e: "eventCreate", date: Date): void;
  (e: "eventClick", event: CalendarEvent, mouseEvent: MouseEvent): void;
  (e: "dateSelect", date: Date): void;
}>();

defineSlots<CalendarEventSlots<MouseEvent>>();

const {
  isToday,
  isSelectedDate: _isSelectedDate,
  handleDateSelect: _handleDateSelect,
  getMiniCalendarWeeks,
  getAllEventsForDay,
  getAgendaEventsForDay,
} = useCalendar();

const [DefineMiniCalendar, MiniCalendar] = createReusableTemplate();
const { isPortrait, isPhone } = useAppLayout();
const isMiniCalendarOpen = ref(false);

const miniCalendarWeeks = computed(() =>
  getMiniCalendarWeeks(props.currentDate),
);

const todaysEvents = computed(() =>
  getAgendaEventsForDay(props.events, props.currentDate),
);

function getChipColor(
  day: Date,
):
  | "error"
  | "info"
  | "success"
  | "primary"
  | "secondary"
  | "warning"
  | "neutral"
  | undefined {
  return isSameAppMonth(day, props.currentDate) ? "primary" : "secondary";
}

function isSelectedDate(date: Date) {
  return _isSelectedDate(date, props.currentDate);
}

function handleDateSelect(date: Date) {
  _handleDateSelect(date, emit);
  isMiniCalendarOpen.value = false;
}

function handleEventClick(event: CalendarEvent, e: MouseEvent) {
  emit("eventClick", event, e);
}
</script>

<template>
  <DefineMiniCalendar>
    <div class="p-4">
      <div class="flex items-center justify-center mb-4">
        <h2 class="text-lg font-semibold text-highlighted">
          {{ formatAppInstant(currentDate, { month: "long", year: "numeric" }) }}
        </h2>
      </div>
      <div class="grid grid-cols-7 gap-1 mb-2">
        <div
          v-for="(day, index) in ['S', 'M', 'T', 'W', 'T', 'F', 'S']"
          :key="index"
          class="text-center text-xs font-medium text-muted py-2"
        >
          {{ day }}
        </div>
      </div>

      <div class="grid grid-cols-7 gap-1">
        <template
          v-for="day in miniCalendarWeeks.flat()"
          :key="formatAppDateKey(day)"
        >
          <div
            class="bg-muted rounded-lg shadow-sm border border-default aspect-square"
          >
            <UChip
              v-if="getAllEventsForDay(events, day).length > 0"
              inset
              size="3xl"
              :color="getChipColor(day)"
              position="bottom-left"
              class="w-full h-full flex items-center justify-center"
            >
              <button
                type="button"
                class="w-full h-full flex items-center justify-center text-sm transition-colors rounded-md hover:bg-accented"
                :class="{
                  'text-dimmed': !isSameAppMonth(day, currentDate),
                  'text-highlighted':
                    isSameAppMonth(day, currentDate)
                    && !isToday(day)
                    && !isSelectedDate(day),
                  'bg-primary text-white font-semibold': isSelectedDate(day),
                  'bg-info/10 text-info font-medium':
                    isToday(day) && !isSelectedDate(day),
                }"
                @click="handleDateSelect(day)"
              >
                {{ formatAppDayNumeric(day) }}
              </button>
            </UChip>

            <button
              v-else
              type="button"
              class="w-full h-full flex items-center justify-center text-sm transition-colors rounded-md hover:bg-accented"
              :class="{
                'text-dimmed': !isSameAppMonth(day, currentDate),
                'text-highlighted':
                  isSameAppMonth(day, currentDate)
                  && !isToday(day)
                  && !isSelectedDate(day),
                'bg-primary text-white font-semibold': isSelectedDate(day),
                'bg-info/10 text-info font-medium':
                  isToday(day) && !isSelectedDate(day),
              }"
              @click="handleDateSelect(day)"
            >
              {{ formatAppDayNumeric(day) }}
            </button>
          </div>
        </template>
      </div>
    </div>
  </DefineMiniCalendar>

  <div
    class="flex h-full w-full"
    :class="isPortrait ? 'flex-col' : 'flex-row'"
  >
    <div
      v-if="!isPhone"
      class="flex-shrink-0 border-default"
      :class="isPortrait ? 'w-full border-b' : 'w-[40%] border-r'"
    >
      <div :class="{ 'mx-auto max-w-md': isPortrait }">
        <MiniCalendar />
      </div>
    </div>
    <div class="flex-1" :class="isPortrait ? 'w-full' : 'w-[60%]'">
      <div class="h-full">
        <div
          class="flex items-center justify-between p-4 border-b border-default"
        >
          <div class="flex items-center gap-3">
            <div
              class="inline-flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold"
              :class="{
                'bg-primary text-white': isToday(currentDate),
                'bg-muted text-muted': !isToday(currentDate),
              }"
            >
              {{ formatAppDayNumeric(currentDate) }}
            </div>
            <div>
              <h3 class="text-base font-semibold text-highlighted">
                {{ formatAppInstant(currentDate, { weekday: "long" }) }}
              </h3>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <slot name="day-header" :day="currentDate" />
            <UPopover v-if="isPhone" v-model:open="isMiniCalendarOpen">
              <UButton
                icon="i-lucide-calendar-search"
                color="neutral"
                variant="ghost"
                size="xl"
                aria-label="Pick a date"
              />
              <template #content>
                <div class="w-[min(20rem,calc(100vw-2rem))]">
                  <MiniCalendar />
                </div>
              </template>
            </UPopover>
          </div>
        </div>
        <div class="p-4">
          <div v-show="todaysEvents.length === 0" class="text-center py-8">
            <UIcon
              name="i-lucide-calendar-off"
              class="w-8 h-8 text-muted mx-auto mb-2"
            />
            <h4 class="text-sm font-medium text-highlighted">
              {{ isToday(currentDate) ? `${emptyLabel} today` : emptyLabel }}
            </h4>
          </div>
          <div
            v-for="event in todaysEvents"
            :key="event.id"
            class="mb-2"
          >
            <slot
              name="event"
              :event="event"
              view="day"
              :compact="false"
              :current-day="currentDate"
              :on-click="(e: MouseEvent) => handleEventClick(event, e)"
            >
              <CalendarEventItem
                :event="event"
                view="agenda"
                @click="(e) => handleEventClick(event, e)"
              />
            </slot>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
