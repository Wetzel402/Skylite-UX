<script setup lang="ts">
import type { Component } from "vue";

import { consola } from "consola";

import type {
  CreateIntegrationInput,
  CreateUserInput,
  Integration,
  User,
} from "~/types/database";
import type { IntegrationSetupDialog } from "~/types/integrations";
import type {
  CalendarMealsDisplay,
  ConnectionTestResult,
  FontPreference,
  NavigationLayout,
} from "~/types/ui";

import SettingsIntegrationDialog from "~/components/settings/settingsIntegrationDialog.vue";
import SettingsUserDialog from "~/components/settings/settingsUserDialog.vue";
import { useAlertToast } from "~/composables/useAlertToast";
import { useAppLayout, useClientPreferences } from "~/composables/useClientPreferences";
import { isDemoMode } from "~/lib/demo";
import { integrationServices } from "~/plugins/03.appInit";
import { getErrorMessage } from "~/types/errors";
import { getSlogan } from "~/types/global";
import {
  clearPendingOAuthIntegrationId,
  createIntegrationService,
  getIntegrationIcon,
  getIntegrationTypeIcon,
  getIntegrationTypeLabel,
  getOAuthErrorMessage,
  integrationNeedsReauth,
  integrationRegistry,
  isIconName,
  readPendingOAuthIntegrationId,
} from "~/types/integrations";
import {
  CALENDAR_MEALS_OPTIONS,
  FONT_OPTIONS,
  getFontStack,
  MAIN_VIEW_OPTIONS,
  NAVIGATION_LAYOUT_OPTIONS,
} from "~/types/ui";

const { users, loading, error, createUser, deleteUser, updateUser }
  = useUsers();
const {
  integrations,
  servicesInitializing,
  createIntegration,
  updateIntegration,
  deleteIntegration,
  getIntegrationLabel,
  getIntegrationsByType,
} = useIntegrations();
const {
  checkIntegrationCache,
  purgeIntegrationCache,
  triggerImmediateSync,
  purgeCalendarEvents,
} = useSyncManager();
const { preferences, updatePreferences } = useClientPreferences();
const { isWideLandscape, pageHeaderClass } = useAppLayout();
const { showError } = useAlertToast();
const { isLoading } = useGlobalLoading();
const { getTextColor } = useCalendar();
const colorMode = useColorMode();
const route = useRoute();
const isDemo = computed(() => isDemoMode());

const setupDialogComponents: Record<IntegrationSetupDialog, Component> = {
  calendarSelect: defineAsyncComponent(
    () => import("~/components/settings/settingsCalendarSelectDialog.vue"),
  ),
  shiftsConfig: defineAsyncComponent(
    () => import("~/components/settings/settingsShiftsConfigDialog.vue"),
  ),
};

const logoLoaded = ref(true);
const isClient = ref(false);
const selectedUser = ref<User | null>(null);
const isUserDialogOpen = ref(false);
const selectedIntegration = ref<Integration | null>(null);
const isIntegrationDialogOpen = ref(false);
const setupDialogIntegration = ref<Integration | null>(null);
const setupDialogComponent = shallowRef<Component | null>(null);
const isSetupDialogOpen = ref(false);
const connectionTestResult = ref<ConnectionTestResult>(null);

const effectiveDark = computed(() => {
  if (!isClient.value)
    return false;
  return colorMode.value === "dark";
});
const isDark = computed({
  get: () => effectiveDark.value,
  set(value: boolean) {
    updatePreferences({ colorMode: value ? "dark" : "light" });
  },
});
const notificationsEnabled = computed({
  get: () => preferences.value?.notifications ?? false,
  set(value: boolean) {
    updatePreferences({ notifications: value });
  },
});
const selectedFont = computed({
  get: () => preferences.value?.font ?? "system",
  set(value: FontPreference) {
    updatePreferences({ font: value });
  },
});
const selectedDefaultView = computed({
  get: () => preferences.value?.defaultView ?? "/calendar",
  set(value: string) {
    updatePreferences({ defaultView: value });
  },
});
const selectedNavigationLayout = computed({
  get: () => preferences.value?.navigationLayout ?? "auto",
  set(value: NavigationLayout) {
    updatePreferences({ navigationLayout: value });
  },
});
const showWeekNumbers = computed({
  get: () => preferences.value?.showWeekNumbers ?? false,
  set(value: boolean) {
    updatePreferences({ showWeekNumbers: value });
  },
});
const selectedCalendarMeals = computed({
  get: () => preferences.value?.calendarMeals ?? "off",
  set(value: CalendarMealsDisplay) {
    updatePreferences({ calendarMeals: value });
  },
});
const hasMealIntegration = computed(() => getIntegrationsByType("meal").length > 0);
const integrationList = computed(() => integrations.value as Integration[]);
const integrationIcons = computed(() => new Map(
  integrationList.value.map(integration => [integration.id, getIntegrationIcon(integration) || "i-lucide-plug"]),
));

onMounted(() => {
  isClient.value = true;
});

onMounted(async () => {
  const oauthError = route.query.error;
  if (oauthError) {
    const message = getOAuthErrorMessage(oauthError);
    if (isLoading.value) {
      const stop = watch(isLoading, (loading) => {
        if (loading)
          return;
        stop();
        showError("Integration authorization failed", message);
      });
    }
    else {
      showError("Integration authorization failed", message);
    }
    removeQueryKeys("error");
  }
  await refreshNuxtData("integrations");
});

watch(
  () => [route.query.openSetup, (integrations.value as Integration[]).length],
  ([openSetup]) => {
    const integrationId = Array.isArray(openSetup) ? openSetup[0] : openSetup;
    if (!integrationId)
      return;
    if (readPendingOAuthIntegrationId() === integrationId)
      clearPendingOAuthIntegrationId();
    nextTick(() => {
      const allIntegrations = integrations.value as Integration[];
      const integration = allIntegrations.find(
        (i: Integration) => i.id === integrationId,
      );
      if (!integration)
        return;
      const config = integrationRegistry.get(integration.service);
      if (config?.setupDialog) {
        setupDialogIntegration.value = integration;
        setupDialogComponent.value = setupDialogComponents[config.setupDialog];
        isSetupDialogOpen.value = true;
      }
    });
  },
  { immediate: true },
);

function removeQueryKeys(...keys: string[]) {
  const q = { ...route.query };
  for (const key of keys)
    delete q[key];
  navigateTo({ path: route.path, query: q }, { replace: true });
}

async function handleUserSave(userData: CreateUserInput) {
  try {
    if (selectedUser.value?.id) {
      const { data: cachedUsers } = useNuxtData("users");
      const previousUsers = cachedUsers.value ? [...cachedUsers.value] : [];

      if (cachedUsers.value && Array.isArray(cachedUsers.value)) {
        const userIndex = cachedUsers.value.findIndex(
          (u: User) => u.id === selectedUser.value!.id,
        );
        if (userIndex !== -1) {
          cachedUsers.value[userIndex] = {
            ...cachedUsers.value[userIndex],
            ...userData,
          };
        }
      }

      try {
        await updateUser(selectedUser.value.id, userData);
        consola.debug("Settings: User updated successfully");
      }
      catch (error) {
        if (cachedUsers.value && previousUsers.length > 0) {
          cachedUsers.value.splice(
            0,
            cachedUsers.value.length,
            ...previousUsers,
          );
        }
        throw error;
      }
    }
    else {
      await createUser(userData);
      consola.debug("Settings: User created successfully");
    }

    isUserDialogOpen.value = false;
    selectedUser.value = null;
  }
  catch (error) {
    consola.error("Settings: Failed to save user:", error);
  }
}

async function handleUserDelete(userId: string) {
  try {
    const { data: cachedUsers } = useNuxtData("users");
    const previousUsers = cachedUsers.value ? [...cachedUsers.value] : [];

    if (cachedUsers.value && Array.isArray(cachedUsers.value)) {
      cachedUsers.value.splice(
        0,
        cachedUsers.value.length,
        ...cachedUsers.value.filter((u: User) => u.id !== userId),
      );
    }

    try {
      await deleteUser(userId);
      consola.debug("Settings: User deleted successfully");
    }
    catch (error) {
      if (cachedUsers.value && previousUsers.length > 0) {
        cachedUsers.value.splice(0, cachedUsers.value.length, ...previousUsers);
      }
      throw error;
    }

    isUserDialogOpen.value = false;
    selectedUser.value = null;
  }
  catch (error) {
    consola.error("Settings: Failed to delete user:", error);
  }
}

function openUserDialog(user: User | null = null) {
  selectedUser.value = user;
  isUserDialogOpen.value = true;
}

async function handleIntegrationSave(integrationData: CreateIntegrationInput) {
  let createdIntegration: Integration | undefined;
  try {
    connectionTestResult.value = {
      success: false,
      message: "Testing connection...",
      isLoading: true,
    };

    if (selectedIntegration.value?.id) {
      const integrationId = selectedIntegration.value.id;
      const previousTypes = selectedIntegration.value.types;
      const createdAt = selectedIntegration.value.createdAt;
      const { data: cachedIntegrations } = useNuxtData("integrations");
      const previousIntegrations = cachedIntegrations.value
        ? [...cachedIntegrations.value]
        : [];

      if (cachedIntegrations.value && Array.isArray(cachedIntegrations.value)) {
        const integrationIndex = cachedIntegrations.value.findIndex(
          (i: Integration) => i.id === integrationId,
        );
        if (integrationIndex !== -1) {
          cachedIntegrations.value[integrationIndex] = {
            ...cachedIntegrations.value[integrationIndex],
            ...integrationData,
            updatedAt: new Date(),
          };
        }
      }

      try {
        connectionTestResult.value = {
          success: false,
          message: "Updating integration...",
          isLoading: true,
        };

        await updateIntegration(integrationId, {
          ...integrationData,
          createdAt,
          updatedAt: new Date(),
        });

        previousTypes
          .filter(type => !integrationData.types.includes(type))
          .forEach(type => purgeIntegrationCache(type, integrationId));

        connectionTestResult.value = {
          success: true,
          message: "Integration updated successfully!",
          isLoading: false,
        };
      }
      catch (error) {
        if (cachedIntegrations.value && previousIntegrations.length > 0) {
          cachedIntegrations.value.splice(
            0,
            cachedIntegrations.value.length,
            ...previousIntegrations,
          );
        }
        throw error;
      }

      if (
        integrationData.enabled
        && integrationData.types.some(type => !checkIntegrationCache(type, integrationId))
      ) {
        try {
          await triggerImmediateSync(integrationId);
        }
        catch (syncError) {
          consola.warn(
            `Settings: Integration ${getIntegrationLabel(integrationId)} saved, but synchronization failed:`,
            syncError,
          );
          connectionTestResult.value = {
            success: true,
            message: "Integration updated, but synchronization needs a retry.",
            isLoading: false,
          };
          showError(
            "Synchronization needs a retry",
            getErrorMessage(syncError, "The integration was saved, but data sync failed."),
          );
        }
      }
    }
    else {
      const { data: cachedIntegrations } = useNuxtData("integrations");
      const previousIntegrations = cachedIntegrations.value
        ? [...cachedIntegrations.value]
        : [];
      const newIntegration = {
        id: `temp-${Date.now()}`,
        ...integrationData,
        createdAt: new Date(),
        updatedAt: new Date(),
        enabled: false,
      };

      if (cachedIntegrations.value && Array.isArray(cachedIntegrations.value)) {
        cachedIntegrations.value.push(newIntegration);
      }

      try {
        connectionTestResult.value = {
          success: false,
          message: "Creating integration...",
          isLoading: true,
        };

        createdIntegration = await createIntegration({
          ...integrationData,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        if (
          cachedIntegrations.value
          && Array.isArray(cachedIntegrations.value)
        ) {
          const tempIndex = cachedIntegrations.value.findIndex(
            (i: Integration) => i.id === newIntegration.id,
          );
          if (tempIndex !== -1) {
            cachedIntegrations.value[tempIndex] = createdIntegration;
          }
        }

        connectionTestResult.value = {
          success: true,
          message: "Integration created successfully!",
          isLoading: false,
        };
      }
      catch (error) {
        if (cachedIntegrations.value && previousIntegrations.length > 0) {
          cachedIntegrations.value.splice(
            0,
            cachedIntegrations.value.length,
            ...previousIntegrations,
          );
        }
        throw error;
      }
    }

    await refreshNuxtData("integrations");

    const { refreshIntegrations } = useIntegrations();
    await refreshIntegrations();

    if (createdIntegration) {
      await navigateTo({
        path: route.path,
        query: { ...route.query, openSetup: createdIntegration.id },
      });
    }

    setTimeout(() => {
      isIntegrationDialogOpen.value = false;
      selectedIntegration.value = null;
      connectionTestResult.value = null;
    }, 1500);
  }
  catch (error) {
    consola.error("Settings: Failed to save integration:", error);
    connectionTestResult.value = {
      success: false,
      error: getErrorMessage(error, "Failed to save integration"),
      isLoading: false,
    };
  }
}

function handleOpenSetup(integrationId: string) {
  navigateTo({
    path: route.path,
    query: { ...route.query, openSetup: integrationId },
  });
  isIntegrationDialogOpen.value = false;
}

function handleSetupDialogClose() {
  removeQueryKeys("openSetup", "success", "integrationId", "error");
  isSetupDialogOpen.value = false;
  setupDialogIntegration.value = null;
  setupDialogComponent.value = null;
}

async function handleCalendarsSaved() {
  if (setupDialogIntegration.value) {
    await triggerImmediateSync(setupDialogIntegration.value.id);

    await new Promise(resolve => setTimeout(resolve, 2500));

    await refreshNuxtData("calendar-events");
  }

  handleSetupDialogClose();
}

function handleCalendarsDisabled(calendarIds: string[]) {
  if (!setupDialogIntegration.value?.id) {
    return;
  }

  const integrationId = setupDialogIntegration.value.id;

  consola.debug(
    `Settings: Purging events from ${calendarIds.length} disabled calendar(s) in integration ${getIntegrationLabel(integrationId)}:`,
    calendarIds,
  );

  purgeCalendarEvents(integrationId, calendarIds);
}

async function handleIntegrationDelete(integrationId: string) {
  try {
    const { data: cachedIntegrations } = useNuxtData("integrations");
    const previousIntegrations = cachedIntegrations.value
      ? [...cachedIntegrations.value]
      : [];

    if (cachedIntegrations.value && Array.isArray(cachedIntegrations.value)) {
      cachedIntegrations.value.splice(
        0,
        cachedIntegrations.value.length,
        ...cachedIntegrations.value.filter(
          (i: Integration) => i.id !== integrationId,
        ),
      );
    }

    try {
      await deleteIntegration(integrationId);
      if (readPendingOAuthIntegrationId() === integrationId)
        clearPendingOAuthIntegrationId();
      consola.debug("Settings: Integration deleted successfully");
    }
    catch (error) {
      if (cachedIntegrations.value && previousIntegrations.length > 0) {
        cachedIntegrations.value.splice(
          0,
          cachedIntegrations.value.length,
          ...previousIntegrations,
        );
      }
      throw error;
    }

    await refreshNuxtData("integrations");

    const { refreshIntegrations } = useIntegrations();
    await refreshIntegrations();

    isIntegrationDialogOpen.value = false;
    selectedIntegration.value = null;
  }
  catch (error) {
    consola.error("Settings: Failed to delete integration:", error);
  }
}

function openIntegrationDialog(integration: Integration | null = null) {
  selectedIntegration.value = integration;
  isIntegrationDialogOpen.value = true;
}

async function handleToggleIntegration(
  integrationId: string,
  enabled: boolean,
) {
  try {
    const integration = (integrations.value as Integration[]).find(
      (i: Integration) => i.id === integrationId,
    );
    if (!integration) {
      throw new Error("Integration not found");
    }

    const { data: cachedIntegrations } = useNuxtData("integrations");
    const previousIntegrations = cachedIntegrations.value
      ? [...cachedIntegrations.value]
      : [];

    if (cachedIntegrations.value && Array.isArray(cachedIntegrations.value)) {
      const integrationIndex = cachedIntegrations.value.findIndex(
        (i: Integration) => i.id === integrationId,
      );
      if (integrationIndex !== -1) {
        cachedIntegrations.value[integrationIndex] = {
          ...cachedIntegrations.value[integrationIndex],
          enabled,
        };
      }
    }

    if (enabled && !integrationNeedsReauth(integration)) {
      try {
        const service = await createIntegrationService(integration);
        if (service) {
          integrationServices.set(integrationId, service);
          service.initialize().catch((error) => {
            consola.warn(
              `Background service initialization failed for ${getIntegrationLabel(integration.id)}:`,
              error,
            );
          });
        }
      }
      catch (serviceError) {
        consola.warn(
          `Failed to create integration service for ${getIntegrationLabel(integration.id)}:`,
          serviceError,
        );
      }
    }
    else {
      try {
        integrationServices.delete(integrationId);
      }
      catch (serviceError) {
        consola.warn(
          `Failed to remove integration service for ${getIntegrationLabel(integration.id)}:`,
          serviceError,
        );
      }
    }

    try {
      await updateIntegration(integrationId, { enabled });

      if (!enabled) {
        integration.types.forEach(type => purgeIntegrationCache(type, integrationId));
        consola.debug(
          `Settings: Purged cache for disabled integration ${getIntegrationLabel(integrationId)}`,
        );
      }

      consola.debug(
        `Settings: Integration ${enabled ? "enabled" : "disabled"} successfully`,
      );
    }
    catch (error) {
      consola.warn(
        `Settings: Rolling back optimistic update for integration ${getIntegrationLabel(integrationId)} due to error:`,
        error,
      );

      if (cachedIntegrations.value && previousIntegrations.length > 0) {
        cachedIntegrations.value.splice(
          0,
          cachedIntegrations.value.length,
          ...previousIntegrations,
        );
      }

      if (enabled) {
        try {
          integrationServices.delete(integrationId);
        }
        catch (rollbackError) {
          consola.warn(
            `Failed to rollback service creation for ${getIntegrationLabel(integration.id)}:`,
            rollbackError,
          );
        }
      }
      else if (!integrationNeedsReauth(integration)) {
        try {
          const service = await createIntegrationService(integration);
          if (service) {
            integrationServices.set(integrationId, service);
            service.initialize().catch((initError) => {
              consola.warn(
                `Background service initialization failed for ${getIntegrationLabel(integration.id)}:`,
                initError,
              );
            });
          }
        }
        catch (rollbackError) {
          consola.warn(
            `Failed to rollback service removal for ${getIntegrationLabel(integration.id)}:`,
            rollbackError,
          );
        }
      }

      throw error;
    }

    if (enabled && !integration.types.every(type => checkIntegrationCache(type, integrationId))) {
      consola.debug(
        `Settings: No cache found for integration ${getIntegrationLabel(integrationId)}, triggering immediate sync`,
      );

      try {
        await triggerImmediateSync(integrationId);
      }
      catch (syncError) {
        consola.warn(
          `Settings: Integration ${getIntegrationLabel(integrationId)} enabled, but synchronization failed:`,
          syncError,
        );
        showError(
          "Synchronization needs a retry",
          getErrorMessage(syncError, "The integration was enabled, but data sync failed."),
        );
      }
    }
  }
  catch (error) {
    consola.error("Settings: Failed to toggle integration:", error);
  }
}

function getServiceLabel(integration: Integration): string {
  return integrationRegistry.get(integration.service)?.label ?? integration.service;
}
</script>

<template>
  <div class="flex w-full flex-col rounded-lg">
    <div
      class="sticky top-0 z-40 bg-default border-b border-default"
      :class="pageHeaderClass"
    >
      <GlobalDateHeader />
    </div>

    <div class="flex-1 bg-default p-3 sm:p-6">
      <div
        class="mx-auto"
        :class="isWideLandscape ? 'max-w-[96rem] grid grid-cols-2 gap-6' : 'max-w-4xl space-y-6'"
      >
        <div
          class="min-w-0 bg-default rounded-lg shadow-sm border border-default p-4 sm:p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-2 mb-6">
            <div>
              <h2 class="text-lg font-semibold text-highlighted">
                Users
              </h2>
            </div>
            <UButton icon="i-lucide-user-plus" @click="openUserDialog()">
              Add User
            </UButton>
          </div>

          <div v-if="loading" class="text-center py-8">
            <UIcon
              name="i-lucide-loader-2"
              class="animate-spin h-8 w-8 mx-auto"
            />
            <p class="text-default mt-2">
              Loading users...
            </p>
          </div>

          <div v-else-if="error" class="text-center py-8 text-error">
            {{ error }}
          </div>

          <div v-else-if="users.length === 0" class="text-center py-8">
            <div class="flex items-center justify-center gap-2 text-default">
              <UIcon name="i-lucide-frown" class="h-10 w-10" />
              <div class="text-center">
                <p class="text-lg">
                  No users found
                </p>
                <p class="text-dimmed">
                  Create your first user to get started
                </p>
              </div>
            </div>
          </div>

          <div v-else>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
              <div
                v-for="user in users"
                :key="user.id"
                class="flex items-center gap-3 p-4 rounded-lg border border-default bg-muted"
              >
                <img
                  :src="
                    user.avatar
                      || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name)}&background=${(user.color || '#06b6d4').replace('#', '')}&color=${getTextColor(user.color || '#06b6d4') === 'white' ? 'FFFFFF' : '000000'}&size=96`
                  "
                  class="w-10 h-10 rounded-full object-cover border border-muted"
                  :alt="user.name"
                >
                <div class="flex-1 min-w-0">
                  <p class="font-medium text-highlighted truncate">
                    {{ user.name }}
                  </p>
                  <p v-if="user.email" class="text-sm text-muted truncate">
                    {{ user.email }}
                  </p>
                  <p v-else class="text-sm text-muted">
                    No email
                  </p>
                </div>
                <div class="flex items-center gap-2">
                  <UButton
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-edit"
                    :aria-label="`Edit ${user.name}`"
                    @click="openUserDialog(user)"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        <div
          class="min-w-0 bg-default rounded-lg shadow-sm border border-default p-4 sm:p-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-2 mb-6">
            <div>
              <h2 class="text-lg font-semibold text-highlighted">
                Integrations
              </h2>
            </div>
            <UButton
              v-if="!isDemo"
              icon="i-lucide-plug"
              @click="openIntegrationDialog()"
            >
              Add Integration
            </UButton>
          </div>

          <div v-if="servicesInitializing" class="text-center py-8">
            <UIcon
              name="i-lucide-loader-2"
              class="animate-spin h-8 w-8 mx-auto"
            />
            <p class="text-default mt-2">
              Initializing integration services...
            </p>
          </div>

          <div
            v-else-if="integrationList.length === 0"
            class="text-center py-8"
          >
            <div class="flex items-center justify-center gap-2 text-default">
              <UIcon name="i-lucide-frown" class="h-10 w-10" />
              <div class="text-center">
                <p class="text-lg">
                  No integrations configured
                </p>
                <p class="text-dimmed">
                  Connect external services to enhance your experience
                </p>
              </div>
            </div>
          </div>

          <div v-else>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
              <div
                v-for="integration in integrationList"
                :key="integration.id"
                class="flex items-center gap-3 p-4 rounded-lg border"
                :class="[
                  integration.enabled
                    ? 'border-primary bg-primary/10'
                    : 'border-default bg-default',
                ]"
              >
                <div
                  class="w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-inverted"
                  :class="[integration.enabled ? 'bg-accented' : 'bg-muted']"
                >
                  <UIcon
                    v-if="isIconName(integrationIcons.get(integration.id))"
                    :name="integrationIcons.get(integration.id)!"
                    class="h-5 w-5"
                  />
                  <img
                    v-else
                    :src="integrationIcons.get(integration.id)"
                    :alt="`${getServiceLabel(integration)} icon`"
                    class="h-5 w-5"
                    style="object-fit: contain"
                  >
                </div>
                <div class="flex-1 min-w-0">
                  <p class="font-medium text-highlighted truncate">
                    {{ integration.name }}
                  </p>
                  <p class="text-sm text-muted truncate">
                    {{ getServiceLabel(integration) }}
                  </p>
                  <div class="mt-1 flex flex-wrap gap-1">
                    <UBadge
                      v-for="type in integration.types"
                      :key="type"
                      :icon="getIntegrationTypeIcon(type)"
                      color="neutral"
                      variant="soft"
                      size="sm"
                    >
                      {{ getIntegrationTypeLabel(type) }}
                    </UBadge>
                    <UBadge
                      v-if="integrationNeedsReauth(integration)"
                      icon="i-lucide-alert-triangle"
                      color="warning"
                      variant="soft"
                      size="sm"
                    >
                      Re-auth Required!
                    </UBadge>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <USwitch
                    :model-value="integration.enabled"
                    color="primary"
                    unchecked-icon="i-lucide-x"
                    checked-icon="i-lucide-check"
                    size="xl"
                    :disabled="isDemo"
                    :aria-label="`Toggle ${integration.name} integration`"
                    @update:model-value="
                      handleToggleIntegration(integration.id, $event)
                    "
                  />
                  <UButton
                    v-if="!isDemo"
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-edit"
                    :aria-label="`Edit ${integration.name}`"
                    @click="openIntegrationDialog(integration)"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        <div
          class="min-w-0 bg-default rounded-lg shadow-sm border border-default p-4 sm:p-6"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          <h2 class="text-lg font-semibold text-highlighted mb-4">
            Application Settings
          </h2>
          <div :class="isWideLandscape ? 'grid grid-cols-2 gap-x-8 gap-y-4' : 'space-y-4'">
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  Dark Mode
                </p>
                <p class="text-sm text-muted">
                  Toggle between light and dark themes
                </p>
              </div>
              <USwitch
                v-model="isDark"
                color="primary"
                checked-icon="i-lucide-moon"
                unchecked-icon="i-lucide-sun"
                size="xl"
                aria-label="Toggle dark mode"
              />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  Notifications
                </p>
                <p class="text-sm text-muted">
                  Enable notifications (Coming Soon™)
                </p>
              </div>
              <USwitch
                v-model="notificationsEnabled"
                color="primary"
                checked-icon="i-lucide-alarm-clock-check"
                unchecked-icon="i-lucide-alarm-clock-off"
                size="xl"
                aria-label="Toggle notifications"
              />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  Font
                </p>
                <p class="text-sm text-muted">
                  Change the app's font
                </p>
              </div>
              <USelect
                v-model="selectedFont"
                :items="FONT_OPTIONS"
                value-attribute="value"
                option-attribute="label"
                :ui="{ content: 'min-w-fit' }"
                aria-label="Select font"
              >
                <template #default>
                  <span
                    :style="{
                      fontFamily: getFontStack(selectedFont),
                    }"
                  >
                    {{ FONT_OPTIONS.find(o => o.value === selectedFont)?.label ?? "System" }}
                  </span>
                </template>
                <template #item-label="{ item }">
                  <span :style="{ fontFamily: getFontStack(item.value) }">
                    {{ item.label }}
                  </span>
                </template>
              </USelect>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  Show week numbers
                </p>
                <p class="text-sm text-muted">
                  Show ISO week number for shift events
                </p>
              </div>
              <USwitch
                v-model="showWeekNumbers"
                color="primary"
                size="xl"
                aria-label="Toggle week numbers"
              />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  Show meals on calendar
                </p>
                <p class="text-sm text-muted">
                  {{ hasMealIntegration ? "Show planned meals on the calendar page" : "Add a meal planning integration to use this" }}
                </p>
              </div>
              <USelect
                v-model="selectedCalendarMeals"
                :items="CALENDAR_MEALS_OPTIONS"
                value-key="value"
                label-key="label"
                :disabled="!hasMealIntegration"
                :ui="{ content: 'min-w-fit' }"
                aria-label="Select how meals are shown on the calendar"
              />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  Default view
                </p>
                <p class="text-sm text-muted">
                  The view that will be shown when you open the app
                </p>
              </div>
              <USelect
                v-model="selectedDefaultView"
                :items="MAIN_VIEW_OPTIONS"
                value-key="path"
                label-key="label"
                :ui="{ content: 'min-w-fit' }"
                aria-label="Select default view"
              >
                <template #default>
                  {{ MAIN_VIEW_OPTIONS.find(o => o.path === selectedDefaultView)?.label ?? "Calendar" }}
                </template>
              </USelect>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  Navigation layout
                </p>
                <p class="text-sm text-muted">
                  Auto uses a sidebar in landscape and a dock in portrait
                </p>
              </div>
              <USelect
                v-model="selectedNavigationLayout"
                :items="NAVIGATION_LAYOUT_OPTIONS"
                value-key="value"
                label-key="label"
                :ui="{ content: 'min-w-fit' }"
                aria-label="Select navigation layout"
              />
            </div>
          </div>
        </div>

        <div
          class="min-w-0 bg-default rounded-lg shadow-sm border border-default p-4 sm:p-6"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          <h2 class="text-lg font-semibold text-highlighted mb-4">
            About
          </h2>
          <div
            class="flex items-center gap-4 mb-6 p-4 bg-muted/30 rounded-lg border border-muted"
          >
            <div
              class="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center"
            >
              <img
                v-if="logoLoaded"
                src="/skylite.svg"
                alt="SkyLite UX Logo"
                class="w-8 h-8"
                style="object-fit: contain"
                @error="logoLoaded = false"
              >
              <UIcon
                v-else
                name="i-lucide-sun"
                class="w-6 h-6 text-primary"
              />
            </div>
            <div class="flex-1">
              <div class="flex items-center justify-between mb-1">
                <h3 class="text-lg font-semibold text-highlighted">
                  SkyLite UX
                </h3>
                <span
                  class="text-xs font-mono text-primary bg-primary/10 border border-primary/20 px-2 py-1 rounded-md"
                >
                  {{ isDemo ? "demo" : `v${$config.public.skyliteVersion}` }}
                </span>
              </div>
              <p class="text-sm text-muted">
                {{ getSlogan() }}
              </p>
            </div>
          </div>
          <div class="mt-6 pt-4 border-t border-muted">
            <p class="text-xs text-muted text-center">
              Built with ❤️ by the community using Nuxt
              {{ $config.public.nuxtVersion.replace("^", "") }} & Nuxt UI
              {{ $config.public.nuxtUiVersion.replace("^", "") }}
            </p>
          </div>
        </div>
      </div>
    </div>

    <SettingsUserDialog
      :user="selectedUser"
      :is-open="isUserDialogOpen"
      @close="isUserDialogOpen = false"
      @save="handleUserSave"
      @delete="handleUserDelete"
    />

    <SettingsIntegrationDialog
      :integration="selectedIntegration"
      :is-open="isIntegrationDialogOpen"
      :existing-integrations="integrations as Integration[]"
      :connection-test-result="connectionTestResult"
      @close="
        () => {
          isIntegrationDialogOpen = false;
          selectedIntegration = null;
        }
      "
      @save="handleIntegrationSave"
      @delete="handleIntegrationDelete"
      @open-setup="handleOpenSetup"
    />

    <component
      :is="setupDialogComponent"
      v-if="isSetupDialogOpen && setupDialogIntegration"
      :integration="setupDialogIntegration"
      :is-open="isSetupDialogOpen"
      @close="handleSetupDialogClose"
      @save="handleCalendarsSaved"
      @calendars-disabled="handleCalendarsDisabled"
    />
  </div>
</template>
