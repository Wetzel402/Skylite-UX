<script setup lang="ts">
import type { JsonObject, JsonValue } from "type-fest";

import { createReusableTemplate } from "@vueuse/core";

import type { CreateIntegrationInput, Integration } from "~/types/database";
import type {
  ConnectionTestResult,
  IntegrationSettingsField,
} from "~/types/ui";

import { generateUniqueName } from "~/composables/useIntegrations";
import { useUsers } from "~/composables/useUsers";
import { getErrorMessage } from "~/types/errors";
import {
  clearPendingOAuthIntegrationId,
  getIntegrationCapabilities,
  getIntegrationTypeIcon,
  getIntegrationTypeLabel,
  integrationNeedsReauth,
  integrationRegistry,
  isIconName,
  readPendingOAuthIntegrationId,
  writePendingOAuthIntegrationId,
} from "~/types/integrations";

import { filterExistingUserIds } from "../../../shared/sanitizeIntegration";

const props = defineProps<{
  integration: Integration | null;
  isOpen: boolean;
  existingIntegrations: Integration[];
  connectionTestResult: ConnectionTestResult;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "save", integration: CreateIntegrationInput): void;
  (e: "delete", integrationId: string): void;
  (e: "testConnection", integration: CreateIntegrationInput): void;
  (e: "openSetup", integrationId: string): void;
}>();

const { isWideLandscape, dialogPanelClass, dialogBarClass } = useAppLayout();
const { users, fetchUsers } = useUsers();
const { data: usersData } = useNuxtData<unknown[]>("users");

const [DefineServiceIcon, ReuseServiceIcon] = createReusableTemplate<{ icon: string; label: string; sizeClass: string }>();
const INTEGRATION_COLUMN_FIELDS = ["apiKey", "baseUrl"];

const show = ref(false);
const name = ref("");
const service = ref("");
const types = ref<string[]>([]);
const enabled = ref(true);
const error = ref<string | null>(null);
const isSaving = ref(false);
const settingsData = ref<Record<string, string | string[] | boolean>>({});
const pendingOAuthIntegrationId = ref<string | null>(null);
const formSessionId = ref(0);
const usersRefreshReady = ref(false);

const panelClass = computed(() => dialogPanelClass("w-[min(425px,calc(100vw-1rem))]"));
const isTestingConnection = computed(() => {
  return (
    props.connectionTestResult?.isLoading
    || (isSaving.value && !props.connectionTestResult)
  );
});
const needsReauth = computed(() => integrationNeedsReauth(props.integration));
const currentIntegrationConfig = computed(() =>
  service.value ? integrationRegistry.get(service.value) : undefined,
);
const setupNeedsReauth = computed(() => {
  const config = currentIntegrationConfig.value;
  return Boolean(
    needsReauth.value
    && config?.startOAuth
    && getIntegrationCapabilities(config).includes("oauth"),
  );
});
const serviceOptions = computed(() => Array.from(integrationRegistry.values()));
const typeItems = computed(() =>
  (currentIntegrationConfig.value?.types ?? []).map(({ type }): { value: string; label: string; typeIcon: string; disabled: boolean } => ({
    value: type,
    label: getIntegrationTypeLabel(type),
    typeIcon: getIntegrationTypeIcon(type),
    disabled: types.value.length === 1 && types.value.includes(type),
  })),
);
const settingsFields = computed((): IntegrationSettingsField[] => {
  const config = currentIntegrationConfig.value;
  if (!config)
    return [];

  const hasCalendarSelect = getIntegrationCapabilities(config).includes("select_calendars");

  if (hasCalendarSelect) {
    return config.settingsFields.filter(
      field => !["user", "eventColor", "useUserColors"].includes(field.key),
    );
  }

  return config.settingsFields;
});

onMounted(() => {
  fetchUsers();
});

watch(
  () => props.isOpen,
  async (isOpen) => {
    if (!isOpen) {
      usersRefreshReady.value = false;
      resetForm();
      return;
    }
    usersRefreshReady.value = false;
    await fetchUsers();
    usersRefreshReady.value = true;
    if (!props.integration?.id)
      pendingOAuthIntegrationId.value = readPendingOAuthIntegrationId();
  },
);

watch(service, () => {
  if (!props.integration?.id || Object.keys(settingsData.value).length === 0) {
    initializeSettingsData();
  }
  if (!props.integration?.id)
    types.value = (currentIntegrationConfig.value?.types ?? []).map(({ type }) => type);
});

watch(
  () => props.integration,
  (newIntegration) => {
    if (newIntegration) {
      nextTick(() => {
        name.value = newIntegration.name || "";
        service.value = newIntegration.service || "";
        types.value = [...newIntegration.types];
        enabled.value = newIntegration.enabled;
        error.value = null;

        initializeSettingsData();
        if (newIntegration.settings && newIntegration.settings.user) {
          settingsData.value.user = newIntegration.settings.user as string[];
        }
        if (newIntegration.settings && newIntegration.settings.eventColor) {
          settingsData.value.eventColor = newIntegration.settings
            .eventColor as string;
        }
        if (
          newIntegration.settings
          && typeof newIntegration.settings.useUserColors === "boolean"
        ) {
          settingsData.value.useUserColors = newIntegration.settings
            .useUserColors as boolean;
        }
        if (newIntegration.settings && newIntegration.settings.clientId) {
          settingsData.value.clientId = newIntegration.settings
            .clientId as string;
        }
        if (newIntegration.settings && newIntegration.settings.clientSecret) {
          settingsData.value.clientSecret = newIntegration.settings
            .clientSecret as string;
        }
      });
    }
    else {
      resetForm();
    }
  },
  { immediate: true },
);

watch(
  [() => settingsData.value.user, usersData, usersRefreshReady],
  () => {
    if (!usersRefreshReady.value)
      return;
    const selected = settingsData.value.user;
    if (!Array.isArray(usersData.value) || !Array.isArray(selected))
      return;
    const existingUserIds = new Set(users.value.map(user => user.id));
    const existing = filterExistingUserIds(selected, existingUserIds);
    if (existing.length !== selected.length)
      settingsData.value.user = existing;
  },
  { deep: true, immediate: true },
);

watch(
  () => settingsData.value.user,
  (userSelection) => {
    const hasUsers = Array.isArray(userSelection) && userSelection.length > 0;
    if (hasUsers) {
      settingsData.value.useUserColors = true;
    }
    else {
      settingsData.value.useUserColors = false;
    }
  },
  { deep: true },
);

function initializeSettingsData() {
  const initialData: Record<string, string | string[] | boolean> = {};
  settingsFields.value.forEach((field: IntegrationSettingsField) => {
    if (field.type === "color") {
      initialData[field.key] = field.placeholder || "#06b6d4";
    }
    else if (field.type === "boolean") {
      if (field.key === "useUserColors") {
        initialData[field.key] = false;
      }
      else {
        initialData[field.key] = false;
      }
    }
    else if (field.key === "user") {
      initialData[field.key] = [];
    }
    else {
      initialData[field.key] = "";
    }
  });
  settingsData.value = initialData;
}

function resetForm() {
  formSessionId.value++;
  name.value = "";
  service.value = "";
  types.value = [];
  enabled.value = true;
  error.value = null;
  isSaving.value = false;
  show.value = false;
  pendingOAuthIntegrationId.value = null;
  initializeSettingsData();
}

function rememberPendingOAuthIntegrationId(id: string) {
  pendingOAuthIntegrationId.value = id;
  writePendingOAuthIntegrationId(id);
}

function retainPendingOAuthIntegrationId(id: string, sessionId: number) {
  if (sessionId === formSessionId.value) {
    rememberPendingOAuthIntegrationId(id);
    return;
  }
  if (!readPendingOAuthIntegrationId())
    writePendingOAuthIntegrationId(id);
}

function getFieldPlaceholder(field: IntegrationSettingsField): string {
  if (props.integration?.id) {
    if (field.key === "apiKey") {
      return "Leave empty to keep current API key, or enter new key";
    }
    if (field.key === "baseUrl") {
      return "Leave empty to keep current URL, or enter new URL";
    }
  }

  return field.placeholder || "";
}

async function handleSave() {
  if (isSaving.value)
    return;

  const config = currentIntegrationConfig.value;
  if (!config) {
    error.value = "Choose a service to connect";
    return;
  }

  const selectedTypes = config.types
    .map(({ type }) => type)
    .filter(type => types.value.includes(type));
  if (selectedTypes.length === 0) {
    error.value = "Select at least one feature";
    return;
  }

  if (!props.integration?.id) {
    const missingFields = settingsFields.value
      .filter(
        field =>
          field.required && !settingsData.value[field.key]?.toString().trim(),
      )
      .map(field => field.label);

    if (missingFields.length > 0) {
      error.value = `Missing required fields: ${missingFields.join(", ")}`;
      return;
    }
  }

  const sessionId = formSessionId.value;
  isSaving.value = true;
  error.value = null;

  try {
    const integrationName
      = name.value.trim()
        || generateUniqueName(
          config.defaultName ?? config.label,
          props.existingIntegrations.map(integration => integration.name),
        );

    const settings: JsonObject = {
      ...((props.integration?.settings as JsonObject | undefined) ?? {}),
    };
    for (const key of INTEGRATION_COLUMN_FIELDS)
      delete settings[key];
    for (const field of config.settingsFields) {
      if (INTEGRATION_COLUMN_FIELDS.includes(field.key))
        continue;
      const v = settingsData.value[field.key];
      if (field.type === "color")
        settings[field.key] = (v as string) || (field.placeholder as string) || "#06b6d4";
      else if (field.type === "boolean")
        settings[field.key] = Boolean(v);
      else if (field.key === "user")
        settings[field.key] = (Array.isArray(v) ? v : []) as JsonValue;
      else
        settings[field.key] = (typeof v === "string" ? v : (field.placeholder as string) ?? "") as string;
    }
    const integrationData: CreateIntegrationInput = {
      name: integrationName,
      types: selectedTypes,
      service: service.value,
      apiKey: null as string | null,
      baseUrl: null as string | null,
      icon: null,
      enabled: enabled.value,
      settings,
    };

    const existingId = props.integration?.id;

    if (
      config.startOAuth
      && getIntegrationCapabilities(config).includes("oauth")
      && (!existingId || needsReauth.value)
    ) {
      const oauthBody = { ...integrationData, settings: { ...settings, needsReauth: true } };
      let integrationId = existingId
        ?? pendingOAuthIntegrationId.value
        ?? readPendingOAuthIntegrationId();
      if (integrationId) {
        try {
          await $fetch(`/api/integrations/${integrationId}`, { method: "PUT", body: oauthBody });
        }
        catch (putError) {
          const notFound = Boolean(
            putError
            && typeof putError === "object"
            && "statusCode" in putError
            && putError.statusCode === 404,
          );
          if (!notFound)
            throw putError;
          if (sessionId !== formSessionId.value)
            return;
          clearPendingOAuthIntegrationId();
          pendingOAuthIntegrationId.value = null;
          integrationId = null;
        }
      }
      if (!integrationId) {
        const created = await $fetch<Integration>("/api/integrations", { method: "POST", body: oauthBody });
        integrationId = created.id;
      }
      retainPendingOAuthIntegrationId(integrationId, sessionId);
      if (sessionId !== formSessionId.value)
        return;
      await refreshNuxtData("integrations");
      if (sessionId !== formSessionId.value)
        return;
      await config.startOAuth(integrationId, settings);
      return;
    }

    const apiKeyValue = settingsData.value.apiKey?.toString().trim();
    const baseUrlValue = settingsData.value.baseUrl?.toString().trim();

    if (!props.integration?.id) {
      integrationData.apiKey = apiKeyValue || "";
      integrationData.baseUrl = baseUrlValue || "";
    }
    else {
      if (apiKeyValue) {
        integrationData.apiKey = apiKeyValue;
      }
      if (baseUrlValue) {
        integrationData.baseUrl = baseUrlValue;
      }
    }

    emit("save", integrationData);
  }
  catch (err) {
    if (sessionId === formSessionId.value)
      error.value = getErrorMessage(err, "Failed to save integration");
  }
  finally {
    if (sessionId === formSessionId.value)
      isSaving.value = false;
  }
}

function handleDelete() {
  if (props.integration?.id) {
    emit("delete", props.integration.id);
  }
}

async function handleOpenSetup() {
  if (!props.integration?.id)
    return;
  if (setupNeedsReauth.value) {
    await handleSave();
    return;
  }
  emit("openSetup", props.integration.id);
  emit("close");
}
</script>

<template>
  <DefineServiceIcon v-slot="{ icon, label, sizeClass }">
    <UIcon
      v-if="isIconName(icon)"
      :name="icon"
      class="text-highlighted"
      :class="sizeClass"
    />
    <img
      v-else
      :src="icon"
      :alt="`${label} icon`"
      :class="sizeClass"
      style="object-fit: contain"
    >
  </DefineServiceIcon>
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
          {{ integration?.id ? "Edit Integration" : "Add Integration" }}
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

      <form
        class="flex-1 min-h-0 overflow-y-auto p-4"
        :class="isWideLandscape ? 'grid grid-cols-2 gap-6 items-start' : 'space-y-6'"
        @submit.prevent="handleSave"
      >
        <div
          v-if="error"
          class="bg-error/10 text-error rounded-md px-3 py-2 text-sm"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          {{ error }}
        </div>

        <div
          v-if="isTestingConnection"
          class="bg-info/10 text-info rounded-md px-3 py-2 text-sm flex items-center gap-2"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          <UIcon name="i-lucide-loader-2" class="animate-spin h-4 w-4" />
          {{ props.connectionTestResult?.message || "Testing connection..." }}
        </div>

        <div
          v-if="
            props.connectionTestResult && !props.connectionTestResult.isLoading
          "
          :class="{ 'col-span-2': isWideLandscape }"
        >
          <div
            v-if="props.connectionTestResult.success"
            class="bg-success/10 text-success rounded-md px-3 py-2 text-sm flex items-center gap-2"
          >
            <UIcon name="i-lucide-check-circle" class="h-4 w-4" />
            {{
              props.connectionTestResult.message
                || "Connection test successful! Integration saved."
            }}
          </div>
          <div
            v-else
            class="bg-error/10 text-error rounded-md px-3 py-2 text-sm flex items-center gap-2"
          >
            <UIcon name="i-lucide-x-circle" class="h-4 w-4" />
            {{
              props.connectionTestResult.error
                || "Connection test failed. Check your API key and base URL."
            }}
          </div>
        </div>

        <div
          v-if="integration?.id && needsReauth"
          class="bg-warning/10 text-warning rounded-md px-3 py-2 text-sm"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          <div class="flex items-start gap-2">
            <UIcon
              name="i-lucide-alert-triangle"
              class="h-4 w-4 mt-0.5 flex-shrink-0"
            />
            <div>
              <p class="font-medium">
                Re-authorization Required
              </p>
              <p class="text-xs mt-1">
                Your {{ integration.name || service }} access has expired or
                been revoked. Click Save to re-authorize.
              </p>
            </div>
          </div>
        </div>

        <div
          v-if="integration?.id"
          class="bg-info/10 text-info rounded-md px-3 py-2 text-sm"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          <div class="flex items-start gap-2">
            <UIcon name="i-lucide-info" class="h-4 w-4 mt-0.5 flex-shrink-0" />
            <div>
              <p class="font-medium">
                Editing existing integration
              </p>
              <p class="text-xs mt-1">
                For security reasons, API keys, client secrets, etc. are not
                displayed. Leave these fields empty to keep current values, or
                enter new values to update them.
              </p>
            </div>
          </div>
        </div>

        <div
          v-if="!currentIntegrationConfig"
          class="space-y-2"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          <label class="block text-sm font-medium text-highlighted">Choose a service</label>
          <div class="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3">
            <button
              v-for="option in serviceOptions"
              :key="option.service"
              type="button"
              class="flex flex-col items-center gap-2 p-4 rounded-lg border border-default bg-muted transition-colors hover:border-primary hover:bg-primary/10"
              @click="service = option.service"
            >
              <ReuseServiceIcon
                :icon="option.icon"
                :label="option.label"
                size-class="h-8 w-8"
              />
              <span class="text-sm font-medium text-highlighted text-center">
                {{ option.label }}
              </span>
              <span class="flex gap-1 text-muted">
                <UIcon
                  v-for="typeConfig in option.types"
                  :key="typeConfig.type"
                  :name="getIntegrationTypeIcon(typeConfig.type)"
                  class="size-4"
                />
              </span>
            </button>
          </div>
        </div>

        <template v-else>
          <div
            v-if="!integration?.id"
            class="flex items-center gap-3 p-3 rounded-lg border border-default bg-muted"
          >
            <ReuseServiceIcon
              :icon="currentIntegrationConfig.icon"
              :label="currentIntegrationConfig.label"
              size-class="h-6 w-6"
            />
            <span class="flex-1 font-medium text-highlighted">
              {{ currentIntegrationConfig.label }}
            </span>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-lucide-arrow-left"
              :disabled="isSaving"
              @click="service = ''"
            >
              Change
            </UButton>
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-medium text-highlighted">Integration Name</label>
            <UInput
              v-model="name"
              placeholder="Jane's Integration"
              class="w-full"
              :ui="{ base: 'w-full' }"
            />
            <p class="text-sm text-muted">
              Optional: If not provided, a name will be generated.
            </p>
          </div>

          <div
            v-for="field in settingsFields"
            :key="field.key"
            class="space-y-2"
          >
            <template v-if="field.type === 'color'">
              <label
                :for="field.key"
                class="block text-sm font-medium text-highlighted"
              >
                {{ field.label }}{{ field.required ? " *" : "" }}
              </label>
              <p v-if="field.description" class="text-sm text-muted">
                {{ field.description }}
              </p>
              <UPopover class="mt-2">
                <UButton
                  label="Choose color"
                  color="neutral"
                  variant="outline"
                >
                  <template #leading>
                    <span
                      :style="{
                        backgroundColor:
                          typeof settingsData[field.key] === 'string'
                            ? (settingsData[field.key] as string)
                            : '#06b6d4',
                      }"
                      class="size-3 rounded-full"
                    />
                  </template>
                </UButton>
                <template #content>
                  <UColorPicker
                    v-model="settingsData[field.key] as string"
                    class="p-2"
                  />
                </template>
              </UPopover>
            </template>
            <template v-else-if="field.type === 'boolean'">
              <UCheckbox
                v-model="settingsData[field.key] as boolean"
                :label="field.label"
              />
            </template>
            <template v-else-if="field.key === 'user'">
              <USelect
                v-model="settingsData[field.key] as string[]"
                :items="users.map((u) => ({ label: u.name, value: u.id }))"
                placeholder="Optional: Select user(s)"
                class="w-full"
                multiple
              />
            </template>
            <template v-else>
              <UInput
                :id="field.key"
                v-model="settingsData[field.key] as string"
                :type="
                  field.type === 'password'
                    ? show
                      ? 'text'
                      : 'password'
                    : field.type
                "
                :placeholder="getFieldPlaceholder(field)"
                class="w-full"
                :ui="{ base: 'w-full' }"
              >
                <template v-if="field.type === 'password'" #trailing>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    :icon="show ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                    :aria-label="show ? 'Hide password' : 'Show password'"
                    @click="show = !show"
                  />
                </template>
              </UInput>
            </template>
            <p v-if="field.description" class="text-sm text-muted">
              {{ field.description }}
            </p>
          </div>

          <div v-if="typeItems.length > 1" class="space-y-2">
            <label class="block text-sm font-medium text-highlighted">Use this integration for</label>
            <UCheckboxGroup
              v-model="types"
              :items="typeItems"
            >
              <template #label="{ item }">
                <span class="inline-flex items-center gap-1.5">
                  <UIcon :name="item.typeIcon" class="size-4" />
                  {{ item.label }}
                </span>
              </template>
            </UCheckboxGroup>
          </div>

          <UButton
            v-if="integration?.id && currentIntegrationConfig.setupDialog"
            color="primary"
            variant="outline"
            :icon="setupNeedsReauth ? 'i-lucide-key-round' : 'i-lucide-settings'"
            class="w-full"
            :loading="setupNeedsReauth && (isTestingConnection || isSaving)"
            :disabled="isTestingConnection || isSaving"
            @click="handleOpenSetup"
          >
            {{ setupNeedsReauth ? `Re-authorize to ${currentIntegrationConfig.setupDialogLabel ?? 'Configure'}` : (currentIntegrationConfig.setupDialogLabel ?? 'Configure') }}
          </UButton>

          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <UCheckbox v-model="enabled" label="Enable integration" />
            </div>
          </div>
        </template>
      </form>

      <div
        class="shrink-0 flex justify-between border-t border-default"
        :class="dialogBarClass"
      >
        <UButton
          v-if="integration?.id"
          color="error"
          variant="ghost"
          icon="i-lucide-trash"
          aria-label="Delete integration"
          @click="handleDelete"
        >
          Delete
        </UButton>
        <div class="flex gap-2" :class="{ 'ml-auto': !integration?.id }">
          <UButton
            color="neutral"
            variant="ghost"
            @click="emit('close')"
          >
            Cancel
          </UButton>
          <UButton
            color="primary"
            :loading="isTestingConnection || isSaving"
            :disabled="isTestingConnection || isSaving || !currentIntegrationConfig"
            @click="handleSave"
          >
            {{ isTestingConnection || isSaving ? "Saving..." : "Save" }}
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>
