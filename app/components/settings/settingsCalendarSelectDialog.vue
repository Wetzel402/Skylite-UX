<script setup lang="ts">
import { consola } from "consola";

import type { Integration } from "~/types/database";
import type {
  CalendarConfig,
  CalendarIntegrationService,
  CalendarListItem,
  IntegrationService,
} from "~/types/integrations";

import { integrationServices } from "~/plugins/03.appInit";
import { getErrorMessage } from "~/types/errors";
import { createIntegrationService } from "~/types/integrations";

import { filterExistingUserIds } from "../../../shared/sanitizeIntegration";

const props = defineProps<{
  integration: Integration | null;
  isOpen: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "save"): void;
  (e: "calendarsDisabled", calendarIds: string[]): void;
}>();

const { dialogPanelClass, dialogBarClass } = useAppLayout();
const { users, fetchUsers } = useUsers();
const { data: usersData } = useNuxtData<unknown[]>("users");

const pending = ref(false);
const availableCalendars = ref<CalendarListItem[]>([]);
const calendarConfigs = ref<CalendarConfig[]>([]);
const originalCalendarConfigs = ref<CalendarConfig[]>([]);
const error = ref<string | null>(null);
const usersRefreshReady = ref(false);

function pruneDeletedUsers() {
  if (!usersRefreshReady.value)
    return;
  if (!Array.isArray(usersData.value))
    return;
  const existingUserIds = new Set(users.value.map(user => user.id));
  calendarConfigs.value.forEach((config) => {
    if (!Array.isArray(config.user))
      return;
    const existing = filterExistingUserIds(config.user, existingUserIds);
    if (existing.length !== config.user.length)
      config.user = existing;
  });
}

const panelClass = computed(() => dialogPanelClass("w-[min(600px,calc(100vw-1rem))]"));

watch(
  [calendarConfigs, usersData, usersRefreshReady],
  () => pruneDeletedUsers(),
  { deep: true, immediate: true },
);

watch(
  () => props.isOpen,
  async (isOpen) => {
    if (!isOpen) {
      usersRefreshReady.value = false;
      return;
    }
    usersRefreshReady.value = false;
    await fetchUsers();
    usersRefreshReady.value = true;
    await loadCalendars();
    pruneDeletedUsers();
    originalCalendarConfigs.value = JSON.parse(
      JSON.stringify(calendarConfigs.value),
    );
  },
  { immediate: true },
);

watch(
  () => props.integration,
  (integration) => {
    if (integration?.settings) {
      const settings = integration.settings as { calendars?: CalendarConfig[] };
      calendarConfigs.value = JSON.parse(
        JSON.stringify(settings.calendars || []),
      );
    }
  },
  { immediate: true },
);

watch(
  () => calendarConfigs.value.map(config => config.user),
  (userArrays) => {
    calendarConfigs.value.forEach((config, index) => {
      const userArray = userArrays[index];
      const hasUsers = Array.isArray(userArray) && userArray.length > 0;
      if (hasUsers) {
        config.useUserColors = true;
      }
      else {
        config.useUserColors = false;
      }
    });
  },
  { deep: true },
);

function supportsCalendarSelection(
  service: IntegrationService,
): service is IntegrationService & Required<Pick<CalendarIntegrationService, "getAvailableCalendars">> {
  return "getAvailableCalendars" in service && typeof service.getAvailableCalendars === "function";
}

async function loadCalendars() {
  if (!props.integration?.id)
    return;

  try {
    pending.value = true;
    error.value = null;

    const service = integrationServices.get(props.integration.id)
      ?? await createIntegrationService(props.integration);
    if (!service || !supportsCalendarSelection(service))
      throw new Error("This integration does not support selecting calendars");

    const calendars = await service.getAvailableCalendars();

    availableCalendars.value = calendars;

    const isInitialSelection = calendarConfigs.value.length === 0;

    calendars.forEach((cal) => {
      const existing = calendarConfigs.value.find(c => c.id === cal.id);
      if (!existing) {
        calendarConfigs.value.push({
          id: cal.id,
          name: cal.summary,
          enabled: isInitialSelection && !!cal.primary,
          user: [],
          eventColor: cal.backgroundColor || "#06b6d4",
          useUserColors: false,
          accessRole: cal.accessRole,
        });
      }
    });
  }
  catch (err) {
    error.value = getErrorMessage(err, "Failed to load calendars");
  }
  finally {
    pending.value = false;
  }
}

async function handleSave() {
  if (!props.integration?.id)
    return;

  try {
    pending.value = true;
    error.value = null;

    const validatedCalendarConfigs = calendarConfigs.value.map((config) => {
      const hasUsers = Array.isArray(config.user) && config.user.length > 0;
      return {
        ...config,
        useUserColors: hasUsers ? config.useUserColors : false,
      };
    });

    const currentSettings
      = (props.integration.settings as Record<string, unknown>) || {};

    await $fetch(`/api/integrations/${props.integration.id}`, {
      method: "PUT",
      body: {
        settings: {
          ...currentSettings,
          calendars: validatedCalendarConfigs,
        },
      },
    });

    await refreshNuxtData("integrations");

    const disabledCalendars = originalCalendarConfigs.value
      .filter((original) => {
        const updated = validatedCalendarConfigs.find(
          c => c.id === original.id,
        );
        return original.enabled && updated && !updated.enabled;
      })
      .map(c => c.id);

    if (disabledCalendars.length > 0) {
      consola.debug(
        `Settings Calendar Select: Detected ${disabledCalendars.length} disabled calendar(s)`,
        disabledCalendars,
      );
      emit("calendarsDisabled", disabledCalendars);
    }

    emit("save");
    emit("close");
  }
  catch (err) {
    error.value
      = err instanceof Error ? err.message : "Failed to save calendar selection";
  }
  finally {
    pending.value = false;
  }
}
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-[100] flex items-center justify-center bg-black/50"
    @click="emit('close')"
  >
    <div
      class="flex flex-col overflow-hidden bg-default"
      :class="panelClass"
      @click.stop
    >
      <div
        class="shrink-0 flex items-center justify-between border-b border-default"
        :class="dialogBarClass"
      >
        <h3 class="text-base font-semibold leading-6">
          Select Calendars
        </h3>
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          class="-my-1"
          aria-label="Close dialog"
          @click="emit('close')"
        />
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        <div
          v-if="error"
          class="bg-error/10 text-error rounded-md px-3 py-2 text-sm"
        >
          {{ error }}
        </div>

        <div
          v-if="pending"
          class="bg-info/10 text-info rounded-md px-3 py-2 text-sm flex items-center gap-2"
        >
          <UIcon name="i-lucide-loader-2" class="animate-spin h-4 w-4" />
          Loading calendars...
        </div>

        <div
          v-if="!pending && calendarConfigs.length === 0"
          class="bg-warning/10 text-warning rounded-md px-3 py-2 text-sm"
        >
          No calendars found
        </div>

        <div class="grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-4">
          <div
            v-for="config in calendarConfigs"
            :key="config.id"
            class="min-w-0 border border-default rounded-lg p-4 space-y-3"
          >
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-3">
                <UCheckbox v-model="config.enabled" :label="config.name" />
              </div>
            </div>

            <div
              v-if="config.accessRole === 'read'"
              class="bg-warning/10 text-warning rounded-md px-3 py-2 text-sm flex items-center gap-2"
            >
              <UIcon name="i-lucide-alert-triangle" class="h-4 w-4" />
              <span>Read only: events cannot be created or edited</span>
            </div>

            <template v-if="config.enabled">
              <div class="space-y-2">
                <label class="block text-sm font-medium text-highlighted">Assigned Users</label>
                <USelect
                  v-model="config.user"
                  :items="users.map((u) => ({ label: u.name, value: u.id }))"
                  placeholder="Optional: Select user(s)"
                  class="w-full"
                  multiple
                />
              </div>

              <div class="space-y-2">
                <label class="block text-sm font-medium text-highlighted">Event Color</label>
                <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <UPopover>
                    <UButton
                      label="Choose color"
                      color="neutral"
                      variant="outline"
                    >
                      <template #leading>
                        <span
                          :style="{
                            backgroundColor: config.eventColor || '#06b6d4',
                          }"
                          class="size-3 rounded-full"
                        />
                      </template>
                    </UButton>
                    <template #content>
                      <UColorPicker v-model="config.eventColor" class="p-2" />
                    </template>
                  </UPopover>
                  <UCheckbox
                    v-model="config.useUserColors"
                    label="Use User Profile Colors"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>

      <div
        class="shrink-0 flex justify-end gap-2 border-t border-default"
        :class="dialogBarClass"
      >
        <UButton
          color="neutral"
          variant="ghost"
          @click="emit('close')"
        >
          Cancel
        </UButton>
        <UButton
          color="primary"
          :loading="pending"
          :disabled="
            pending || calendarConfigs.filter((c) => c.enabled).length === 0
          "
          @click="handleSave"
        >
          {{ pending ? "Saving..." : "Save" }}
        </UButton>
      </div>
    </div>
  </div>
</template>
