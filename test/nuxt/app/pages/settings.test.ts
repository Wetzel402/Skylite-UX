import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

import Settings from "../../../../app/pages/settings.vue";
import {
  clearPendingOAuthIntegrationId,
  getOAuthErrorMessage,
  readPendingOAuthIntegrationId,
  writePendingOAuthIntegrationId,
} from "~/types/integrations";

const showError = vi.hoisted(() => vi.fn());
const calendarSetupStub = vi.hoisted(() => ({
  emits: ["close"],
  template: "<button class=\"setup-dialog\" @click=\"$emit('close')\" />",
}));
const isLoading = ref(true);
const googleIntegration = {
  id: "integration-1",
  name: "Google",
  types: ["calendar"],
  service: "google",
  apiKey: null,
  baseUrl: null,
  icon: null,
  enabled: true,
  settings: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};
const integrations = ref([googleIntegration]);

vi.mock("~/composables/useAlertToast", () => ({
  useAlertToast: () => ({ showError }),
}));

vi.mock("~/composables/useClientPreferences", () => ({
  useClientPreferences: () => ({
    preferences: ref({}),
    updatePreferences: vi.fn(),
  }),
  useAppLayout: () => ({
    isWideLandscape: ref(false),
    pageHeaderClass: "",
  }),
}));

mockNuxtImport("useUsers", () => () => ({
  users: ref([]),
  loading: ref(false),
  error: ref(null),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  updateUser: vi.fn(),
}));

mockNuxtImport("useIntegrations", () => () => ({
  integrations,
  servicesInitializing: ref(false),
  createIntegration: vi.fn(),
  updateIntegration: vi.fn(),
  deleteIntegration: vi.fn(),
  getIntegrationLabel: vi.fn(),
  getIntegrationsByType: () => [],
  refreshIntegrations: vi.fn(),
}));

mockNuxtImport("useSyncManager", () => () => ({
  checkIntegrationCache: vi.fn(),
  purgeIntegrationCache: vi.fn(),
  triggerImmediateSync: vi.fn(),
  purgeCalendarEvents: vi.fn(),
  setCachedIntegrationData: vi.fn(),
}));

mockNuxtImport("useGlobalLoading", () => () => ({
  isLoading,
  armLoadingTimeout: vi.fn(),
  clearLoadingTimeout: vi.fn(),
  setLoading: vi.fn(),
  setMessage: vi.fn(),
  setLoadingState: vi.fn(),
}));

mockNuxtImport("refreshNuxtData", () => vi.fn().mockResolvedValue(undefined));

const stubs = {
  GlobalDateHeader: true,
  SettingsCalendarSelectDialog: calendarSetupStub,
  SettingsIntegrationDialog: true,
  SettingsUserDialog: true,
};

beforeEach(() => {
  showError.mockClear();
  isLoading.value = true;
  integrations.value = [];
  clearPendingOAuthIntegrationId();
});

describe("settings OAuth error query", () => {
  it("shows the access-denied toast after the splash clears and drops the error query", async () => {
    await mountSuspended(Settings, {
      route: "/settings?error=access_denied",
      global: { stubs },
    });

    expect(showError).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(useRoute().query.error).toBeUndefined();
    });

    isLoading.value = false;
    await nextTick();

    expect(showError).toHaveBeenCalledWith(
      "Integration authorization failed",
      getOAuthErrorMessage("access_denied"),
    );
  });

  it("does not show an error toast without an error query", async () => {
    await mountSuspended(Settings, {
      route: "/settings",
      global: { stubs },
    });

    isLoading.value = false;
    await nextTick();

    expect(showError).not.toHaveBeenCalled();
  });

  it("shows the state-mismatch toast immediately when the splash is already clear", async () => {
    isLoading.value = false;

    await mountSuspended(Settings, {
      route: "/settings?error=state_mismatch",
      global: { stubs },
    });

    expect(showError).toHaveBeenCalledWith(
      "Integration authorization failed",
      getOAuthErrorMessage("state_mismatch"),
    );
  });
});

describe("settings openSetup query", () => {
  it("opens the calendar setup dialog and clears the return query on close", async () => {
    integrations.value = [googleIntegration];
    writePendingOAuthIntegrationId("integration-1");

    const wrapper = await mountSuspended(Settings, {
      route: "/settings?openSetup=integration-1&success=1&integrationId=integration-1",
      global: { stubs },
    });

    expect(readPendingOAuthIntegrationId()).toBeNull();
    const dialog = wrapper.find(".setup-dialog");
    expect(dialog.exists()).toBe(true);

    await dialog.trigger("click");
    await vi.waitFor(() => {
      expect(useRoute().query.openSetup).toBeUndefined();
    });
    expect(useRoute().query.success).toBeUndefined();
    expect(useRoute().query.integrationId).toBeUndefined();
    expect(wrapper.find(".setup-dialog").exists()).toBe(false);
  });

  it("leaves the pending id and stays closed when openSetup does not match an integration", async () => {
    writePendingOAuthIntegrationId("integration-1");

    const wrapper = await mountSuspended(Settings, {
      route: "/settings?openSetup=missing",
      global: { stubs },
    });
    await nextTick();

    expect(readPendingOAuthIntegrationId()).toBe("integration-1");
    expect(wrapper.find(".setup-dialog").exists()).toBe(false);
  });
});
