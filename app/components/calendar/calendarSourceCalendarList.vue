<script setup lang="ts">
import { createReusableTemplate } from "@vueuse/core";

import type { SourceCalendar } from "~/types/calendar";

type CalendarUser = {
  name?: string | null;
  avatar?: string | null;
  color?: string | null;
};

type SourceCalendarListItem = SourceCalendar & {
  calendarName: string;
  displayColor: string;
  user: CalendarUser | null;
  eventUsers: (CalendarUser & { id: string })[];
  userSelectable: boolean;
};

type AvatarItem = {
  key: string;
  src?: string;
  alt: string;
  color?: string;
  icon?: string;
};

const props = defineProps<{
  calendars: SourceCalendarListItem[];
  selectedKeys: ReadonlySet<string>;
}>();

const emit = defineEmits<{
  (e: "toggle", calendar: SourceCalendar): void;
}>();

const [DefineAvatar, ReuseAvatar] = createReusableTemplate<{ avatar: AvatarItem }>();

const accordionItems = [{ value: "calendars", label: "Calendars", content: "" }];

function getAvatars(calendar: SourceCalendarListItem): AvatarItem[] {
  if (calendar.userSelectable && calendar.eventUsers.length > 0) {
    return calendar.eventUsers.map(user => ({
      key: user.id,
      src: user.avatar || undefined,
      alt: user.name || "",
      color: user.avatar ? undefined : user.color || calendar.displayColor,
      icon: user.avatar ? undefined : "i-lucide-user",
    }));
  }
  return [{
    key: `${calendar.integrationId}-${calendar.calendarId}`,
    src: calendar.user?.avatar || undefined,
    alt: calendar.user?.name || "",
    color: calendar.user ? undefined : calendar.displayColor,
    icon: calendar.user ? undefined : "i-lucide-calendar",
  }];
}

const calendarRows = computed(() => props.calendars.map((calendar) => {
  const key = `${calendar.integrationId}-${calendar.calendarId}`;
  return {
    calendar,
    key,
    avatars: getAvatars(calendar),
    isSelected: calendar.canEdit && props.selectedKeys.has(key),
  };
}));

function getToggleLabel(canEdit: boolean, isSelected: boolean) {
  if (!canEdit)
    return "Read only calendar";
  return isSelected ? "Deselect calendar for editing" : "Select calendar for editing";
}
</script>

<template>
  <DefineAvatar v-slot="{ avatar }">
    <UAvatar
      :src="avatar.src"
      :alt="avatar.alt"
      size="sm"
      :ui="{
        root: avatar.color ? 'ring-0 border-0 shadow-none' : '',
        image: 'object-cover',
        fallback: avatar.color ? 'ring-0 border-0 shadow-none' : '',
      }"
      :style="avatar.color ? { backgroundColor: avatar.color } : undefined"
    >
      <template v-if="avatar.icon" #fallback>
        <UIcon :name="avatar.icon" class="h-4 w-4" />
      </template>
    </UAvatar>
  </DefineAvatar>
  <div v-if="calendars.length" class="space-y-2">
    <UAccordion :items="accordionItems">
      <template #body>
        <div class="space-y-1">
          <div
            v-for="row in calendarRows"
            :key="row.key"
            class="flex items-center justify-between rounded-md border border-default px-3 py-2 text-sm"
          >
            <div class="flex items-center gap-2 flex-1 min-w-0">
              <UAvatarGroup v-if="row.avatars.length > 1" size="sm">
                <ReuseAvatar
                  v-for="avatar in row.avatars"
                  :key="avatar.key"
                  :avatar="avatar"
                />
              </UAvatarGroup>
              <ReuseAvatar v-else-if="row.avatars[0]" :avatar="row.avatars[0]" />
              <span class="truncate">
                {{ row.calendar.calendarName }}
              </span>
            </div>
            <UButton
              :icon="row.calendar.canEdit ? 'i-lucide-pencil' : 'i-lucide-pencil-off'"
              :color="row.isSelected ? 'primary' : 'neutral'"
              variant="ghost"
              size="sm"
              :disabled="!row.calendar.canEdit"
              :aria-label="getToggleLabel(row.calendar.canEdit, row.isSelected)"
              @click="row.calendar.canEdit && emit('toggle', row.calendar)"
            />
          </div>
        </div>
      </template>
    </UAccordion>
  </div>
</template>
