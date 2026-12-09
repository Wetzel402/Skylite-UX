import { consola } from "consola";

import type { Integration } from "~/types/database";
import type { ShiftAssignmentItem, ShiftRotationItem } from "~/types/integrations";

import { createDemoId, ensureDemoStore, isDemoMode, setNuxtData } from "~/lib/demo";
import { integrationServices } from "~/plugins/03.appInit";
import { getErrorMessage } from "~/types/errors";
import { createIntegrationService, formatIntegrationLabel, integrationNeedsReauth } from "~/types/integrations";

export function generateUniqueName(baseName: string, existingNames: string[]): string {
  if (!existingNames.includes(baseName))
    return baseName;
  let counter = 2;
  while (existingNames.includes(`${baseName} (${counter})`))
    counter++;
  return `${baseName} (${counter})`;
}

function syncDemoIntegrations(integrations: Integration[]) {
  const store = ensureDemoStore();
  store.value.integrations = integrations;
  setNuxtData("integrations", integrations);
}

export function useShiftsData(
  integrationId: string,
  options: { server?: boolean; lazy?: boolean; immediate?: boolean } = {},
) {
  const rotations = useAsyncData(
    `shifts-rotations-${integrationId}`,
    () => {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        return Promise.resolve(store.value.shiftsRotations[integrationId] || []);
      }
      return $fetch<ShiftRotationItem[]>(`/api/integrations/${integrationId}/shifts/rotations`);
    },
    options,
  );
  const assignments = useAsyncData(
    `shifts-assignments-${integrationId}`,
    () => {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        return Promise.resolve(store.value.shiftsAssignments[integrationId] || []);
      }
      return $fetch<ShiftAssignmentItem[]>(`/api/integrations/${integrationId}/shifts/assignments`);
    },
    options,
  );
  return { rotations, assignments };
}

export function useIntegrations() {
  const { data: cachedIntegrations }
    = useNuxtData<Integration[]>("integrations");

  const integrations = computed(() => {
    return cachedIntegrations.value || [];
  });

  const serviceBackedIntegrations = computed(() =>
    integrations.value.filter(i => i.enabled && !integrationNeedsReauth(i)),
  );

  const initialized = computed(() => {
    if (isDemoMode())
      return true;
    if (!integrations.value.length)
      return false;
    return serviceBackedIntegrations.value.every(i => integrationServices.has(i.id));
  });

  const servicesInitializing = computed(() => {
    if (isDemoMode())
      return false;
    if (!integrations.value.length)
      return false;
    return serviceBackedIntegrations.value.length > 0 && !initialized.value;
  });

  const getIntegrationLabel = (integrationId: string) => {
    const integration = integrations.value.find(i => i.id === integrationId);
    return integration ? formatIntegrationLabel(integration) : integrationId;
  };

  const fetchIntegrations = async () => {
    try {
      if (!isDemoMode()) {
        await refreshNuxtData("integrations");
      }
      consola.debug(
        "Use Integrations: Integrations data refreshed successfully",
      );
    }
    catch (err) {
      consola.error("Use Integrations: Error refreshing integrations:", err);
    }
  };

  const refreshIntegrations = async () => {
    await fetchIntegrations();
  };

  const createIntegration = async (integration: Omit<Integration, "id">) => {
    try {
      if (isDemoMode()) {
        const now = new Date();
        const response = {
          ...integration,
          id: createDemoId("demo-integration"),
          createdAt: now,
          updatedAt: now,
        };
        const store = ensureDemoStore();
        syncDemoIntegrations([...store.value.integrations, response]);
        consola.debug(
          "Use Integrations: Demo integration created:",
          formatIntegrationLabel(response),
        );
        return response;
      }

      const response = await $fetch<Integration>("/api/integrations", {
        method: "POST",
        body: integration,
      });

      await refreshNuxtData("integrations");

      if (response.service === "shifts") {
        const { rotations, assignments } = useShiftsData(response.id, { server: false, lazy: false });
        await Promise.all([rotations, assignments]);
      }

      if (response.enabled && !integrationNeedsReauth(response)) {
        const service = await createIntegrationService(response);
        if (service) {
          integrationServices.set(response.id, service);
          await service.initialize();
        }
      }

      if (response.enabled) {
        try {
          await $fetch("/api/sync/register", {
            method: "POST",
            body: response,
          });
          consola.debug(
            "Use Integrations: Integration registered with sync manager:",
            formatIntegrationLabel(response),
          );

          const { triggerImmediateSync } = useSyncManager();
          await triggerImmediateSync(response.id);
          consola.debug(
            "Use Integrations: Immediate sync triggered for new integration:",
            formatIntegrationLabel(response),
          );
        }
        catch (syncError) {
          consola.warn(
            "Use Integrations: Failed to register integration with sync manager:",
            syncError,
          );
        }
      }

      consola.debug(
        "Use Integrations: Integration created successfully:",
        formatIntegrationLabel(response),
      );
      return response;
    }
    catch (err) {
      const errorMessage = getErrorMessage(err, "Failed to create integration");
      consola.error("Use Integrations: Error creating integration:", err);
      throw new Error(errorMessage);
    }
  };

  const updateIntegration = async (
    id: string,
    updates: Partial<Integration>,
  ) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const nextIntegrations = store.value.integrations.map((item) => {
          if (item.id !== id)
            return item;
          return {
            ...item,
            ...updates,
            updatedAt: new Date(),
          };
        });
        const response = nextIntegrations.find(item => item.id === id);
        syncDemoIntegrations(nextIntegrations);
        consola.debug(
          "Use Integrations: Demo integration updated:",
          response ? formatIntegrationLabel(response) : id,
        );
        return response;
      }

      const response = await $fetch<Integration>(`/api/integrations/${id}`, {
        method: "PUT",
        body: updates,
      });

      await refreshNuxtData("integrations");

      if (response.enabled) {
        if (integrationNeedsReauth(response)) {
          integrationServices.delete(response.id);
        }
        else {
          const service = await createIntegrationService(response);
          if (service) {
            integrationServices.set(response.id, service);
            await service.initialize();
          }
        }

        try {
          await $fetch("/api/sync/register", {
            method: "POST",
            body: response,
          });
          consola.debug(
            "Use Integrations: Integration re-registered with sync manager:",
            formatIntegrationLabel(response),
          );
        }
        catch (syncError) {
          consola.warn(
            "Use Integrations: Failed to re-register integration with sync manager:",
            syncError,
          );
        }
      }
      else {
        integrationServices.delete(response.id);
      }

      consola.debug(
        "Use Integrations: Integration updated successfully:",
        formatIntegrationLabel(response),
      );
      return response;
    }
    catch (err) {
      const errorMessage = getErrorMessage(err, "Failed to update integration");
      consola.error("Use Integrations: Error updating integration:", err);
      throw new Error(errorMessage);
    }
  };

  const deleteIntegration = async (id: string) => {
    const integrationLabel = getIntegrationLabel(id);
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        syncDemoIntegrations(store.value.integrations.filter(item => item.id !== id));
        consola.debug("Use Integrations: Demo integration deleted:", integrationLabel);
        return;
      }

      await $fetch(`/api/integrations/${id}`, {
        method: "DELETE",
      });

      integrationServices.delete(id);

      await refreshNuxtData("integrations");

      consola.debug("Use Integrations: Integration deleted successfully:", integrationLabel);
    }
    catch (err) {
      const errorMessage = getErrorMessage(err, "Failed to delete integration");
      consola.error("Use Integrations: Error deleting integration:", err);
      throw new Error(errorMessage);
    }
  };

  const getIntegrationsByType = (type: string): Integration[] =>
    integrations.value.filter(integration => integration.enabled && integration.types.includes(type));

  const getService = (integrationId: string) => {
    return integrationServices.get(integrationId);
  };

  return {
    integrations: readonly(integrations),
    initialized: readonly(initialized),
    servicesInitializing: readonly(servicesInitializing),

    fetchIntegrations,
    refreshIntegrations,
    createIntegration,
    updateIntegration,
    deleteIntegration,
    getIntegrationsByType,
    getService,
    getIntegrationLabel,
  };
}
