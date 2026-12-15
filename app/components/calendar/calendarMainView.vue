<script setup lang="ts">
import { createReusableTemplate } from "@vueuse/core";
import { addDays } from "date-fns";

import type { CalendarEvent, CalendarView } from "~/types/calendar";
import type { Integration } from "~/types/database";
import type { MealPlanEntry } from "~/types/integrations";

import GlobalDateHeader from "~/components/global/globalDateHeader.vue";
import GlobalFloatingActionButton from "~/components/global/globalFloatingActionButton.vue";
import { useCalendar } from "~/composables/useCalendar";
import { useCalendarIntegrations } from "~/composables/useCalendarIntegrations";
import { useAppLayout, useClientPreferences } from "~/composables/useClientPreferences";
import {
  getMealsByDate,
  getMealSummaryDate,
  mealDayToCalendarEvent,
  useMealPlans,
} from "~/composables/useMealPlans";
import { formatAppDateKey } from "~/lib/appTimezone";
import { DEFAULT_LOCAL_EVENT_COLOR } from "~/types/global";

const props = defineProps<{
  events: CalendarEvent[];
  initialView?: CalendarView;
  getIntegrationCapabilities?: (
    event: CalendarEvent,
  ) => { capabilities: string[]; serviceName?: string } | undefined;
}>();

const emit = defineEmits<{
  (e: "eventAdd", event: CalendarEvent): void;
  (e: "eventUpdate", event: CalendarEvent): void;
  (e: "eventDelete", eventId: string): void;
  (e: "viewChange", view: CalendarView): void;
}>();

const { getEventsForDateRange, useCalendarNavigation } = useCalendar();
const { calendarIntegrations } = useCalendarIntegrations();
const { pageHeaderClass } = useAppLayout();
const { preferences } = useClientPreferences();
const { hasMealIntegrations, trackMealRange } = useMealPlans();

const [DefineMealButton, ReuseMealButton] = createReusableTemplate<{ day: Date }>();

const isEventDialogOpen = ref(false);
const selectedEvent = ref<CalendarEvent | null>(null);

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
} = useCalendarNavigation("calendar-current-date", props.initialView || "week", {
  isShortcutBlocked: () => isEventDialogOpen.value,
  onViewChange: newView => emit("viewChange", newView),
});

watch(() => props.initialView, (v) => {
  if (v)
    setView(v);
});

const calendarMeals = computed(() =>
  hasMealIntegrations.value ? preferences.value?.calendarMeals ?? "off" : "off",
);

const mealsInRange = trackMealRange(viewRange, () => calendarMeals.value !== "off");

const mealsByDateInRange = computed(() =>
  calendarMeals.value === "off" ? new Map<string, MealPlanEntry[]>() : getMealsByDate(mealsInRange.value),
);

const mealDatesInRange = computed(() => new Set(mealsByDateInRange.value.keys()));

const mealSummaryEvents = computed(() =>
  calendarMeals.value === "event"
    ? Array.from(mealsByDateInRange.value, ([date, entries]) => mealDayToCalendarEvent(date, entries))
    : [],
);

const filteredEvents = computed(() => [
  ...mealSummaryEvents.value,
  ...getEventsForDateRange(props.events, viewRange.value.start, viewRange.value.end),
]);

function hasMealsOn(day: Date) {
  return mealDatesInRange.value.has(formatAppDateKey(day));
}

function openMealPlanner(date: string) {
  navigateTo({ path: "/mealPlanner", query: { date, view: "day" } });
}

function handleEventSelect(event: CalendarEvent) {
  const mealDate = getMealSummaryDate(event);
  if (mealDate) {
    openMealPlanner(mealDate);
    return;
  }
  selectedEvent.value = event;
  isEventDialogOpen.value = true;
}

function handleEventCreate(date: Date) {
  selectedEvent.value = {
    id: "",
    title: "",
    description: "",
    start: date,
    end: addDays(date, 1),
    allDay: false,
    color: DEFAULT_LOCAL_EVENT_COLOR,
  };
  isEventDialogOpen.value = true;
}

function handleEventSave(event: CalendarEvent) {
  if (event.id) {
    emit("eventUpdate", event);
  }
  else {
    emit("eventAdd", event);
  }
  isEventDialogOpen.value = false;
  selectedEvent.value = null;
}

function handleEventDelete(eventId: string) {
  emit("eventDelete", eventId);
  isEventDialogOpen.value = false;
  selectedEvent.value = null;
}

function handleCreateEvent() {
  handleEventCreate(currentDate.value);
}
</script>

<template>
  <DefineMealButton v-slot="{ day }">
    <UButton
      v-if="hasMealsOn(day)"
      icon="i-lucide-utensils"
      color="neutral"
      variant="ghost"
      size="xs"
      aria-label="View meals for this day"
      @click.stop="openMealPlanner(formatAppDateKey(day))"
    />
  </DefineMealButton>
  <div
    class="flex h-[calc(100dvh_-_2rem_-_var(--app-nav-offset))] w-full flex-col rounded-lg"
  >
    <div
      class="sticky top-0 z-40 bg-default border-b border-default"
      :class="pageHeaderClass"
    >
      <GlobalDateHeader
        :show-navigation="true"
        :show-view-selector="true"
        :current-date="currentDate"
        :view="view"
        @previous="handlePrevious"
        @next="handleNext"
        @today="handleToday"
        @view-change="setView"
        @date-change="(newDate) => (currentDate = newDate)"
      />
    </div>
    <div class="flex flex-1 flex-col min-h-0 overflow-y-auto">
      <GlobalMonthView
        v-if="view === 'month'"
        :weeks="monthWeeks"
        :events="filteredEvents"
        :is-current-month="isCurrentMonth"
        @event-click="handleEventSelect"
        @event-create="handleEventCreate"
      >
        <template v-if="calendarMeals === 'icon'" #day-header="{ day }">
          <ReuseMealButton :day="day" />
        </template>
      </GlobalMonthView>
      <GlobalWeekView
        v-if="view === 'week'"
        :start-date="currentDate"
        :events="filteredEvents"
        @event-click="handleEventSelect"
        @event-create="handleEventCreate"
      >
        <template v-if="calendarMeals === 'icon'" #day-header="{ day }">
          <ReuseMealButton :day="day" />
        </template>
      </GlobalWeekView>
      <GlobalDayView
        v-if="view === 'day'"
        :current-date="currentDate"
        :events="filteredEvents"
        @event-click="handleEventSelect"
        @event-create="handleEventCreate"
        @date-select="(date) => (currentDate = date)"
      >
        <template v-if="calendarMeals === 'icon'" #day-header="{ day }">
          <ReuseMealButton :day="day" />
        </template>
      </GlobalDayView>
      <GlobalAgendaView
        v-if="view === 'agenda'"
        :days="agendaDays"
        :events="filteredEvents"
        :show-empty-days="calendarMeals === 'icon' && mealDatesInRange.size > 0"
        @event-click="handleEventSelect"
      >
        <template v-if="calendarMeals === 'icon'" #day-header="{ day }">
          <ReuseMealButton :day="day" />
        </template>
      </GlobalAgendaView>
    </div>
  </div>
  <GlobalFloatingActionButton
    icon="i-lucide-plus"
    label="Add new event"
    color="primary"
    size="lg"
    position="bottom-right"
    @click="handleCreateEvent"
  />
  <CalendarEventDialog
    :event="selectedEvent"
    :is-open="isEventDialogOpen"
    :integrations="
      calendarIntegrations && calendarIntegrations.length > 0
        ? (calendarIntegrations as Integration[])
        : undefined
    "
    :integration-capabilities="
      selectedEvent && props.getIntegrationCapabilities
        ? props.getIntegrationCapabilities(selectedEvent)?.capabilities
        : undefined
    "
    :integration-service-name="
      selectedEvent && props.getIntegrationCapabilities
        ? props.getIntegrationCapabilities(selectedEvent)?.serviceName
        : undefined
    "
    @close="
      isEventDialogOpen = false;
      selectedEvent = null;
    "
    @save="handleEventSave"
    @delete="handleEventDelete"
  />
</template>
