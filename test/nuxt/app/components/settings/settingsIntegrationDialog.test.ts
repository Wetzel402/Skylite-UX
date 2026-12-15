import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { readBody, setResponseStatus } from "h3";
import type { JsonObject } from "type-fest";
import { nextTick } from "vue";

import type { Integration } from "~/types/database";
import type { IntegrationConfig } from "~/types/integrations";

import {
  clearPendingOAuthIntegrationId,
  integrationRegistry,
  writePendingOAuthIntegrationId,
} from "~/types/integrations";

const PENDING_OAUTH_INTEGRATION_KEY = "skylite.pendingOAuthIntegrationId";

const { refreshNuxtDataMock } = vi.hoisted(() => ({
  refreshNuxtDataMock: vi.fn(async () => undefined),
}));

mockNuxtImport("refreshNuxtData", () => refreshNuxtDataMock);

const steps: string[] = [];

import SettingsIntegrationDialog from "../../../../../app/components/settings/settingsIntegrationDialog.vue";

const SERVICE = "oauth-test";

const startOAuth = vi.fn(async () => {
  steps.push("startOAuth");
});

const oauthConfig: IntegrationConfig = {
  service: SERVICE,
  label: "OAuth Test",
  types: [{ type: "calendar", syncInterval: 10, capabilities: ["get_events", "oauth"] }],
  settingsFields: [
    { key: "clientId", label: "Client ID", type: "text", required: true },
    { key: "clientSecret", label: "Client Secret", type: "password", required: true },
  ],
  icon: "i-lucide-plug",
  dialogFields: [],
  setupDialog: "calendarSelect",
  setupDialogLabel: "Select Calendars",
  startOAuth,
};

function flaggedIntegration(): Integration {
  return {
    id: "int-1",
    name: "Family Calendar",
    types: ["calendar"],
    service: SERVICE,
    apiKey: null,
    baseUrl: null,
    icon: null,
    enabled: true,
    settings: { clientId: "old-client", needsReauth: true },
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-01T00:00:00Z"),
  };
}

async function mountDialog() {
  const wrapper = await mountSuspended(SettingsIntegrationDialog, {
    props: {
      integration: flaggedIntegration(),
      isOpen: true,
      existingIntegrations: [],
      connectionTestResult: null,
    },
  });
  await nextTick();
  await nextTick();
  return wrapper;
}

function findButton(wrapper: Awaited<ReturnType<typeof mountDialog>>, label: string) {
  const button = wrapper.findAll("button").find(b => b.text().trim() === label);
  if (!button)
    throw new Error(`Button "${label}" not found`);
  return button;
}

describe("SettingsIntegrationDialog re-authorization", () => {
  const cleanups: (() => void)[] = [];
  let putBody: { name?: string; settings?: JsonObject } | null;

  beforeEach(() => {
    steps.length = 0;
    putBody = null;
    startOAuth.mockClear();
    refreshNuxtDataMock.mockClear();
    clearPendingOAuthIntegrationId();
    integrationRegistry.set(SERVICE, oauthConfig);
  });

  afterEach(() => {
    cleanups.splice(0).forEach(cleanup => cleanup());
    clearPendingOAuthIntegrationId();
    integrationRegistry.delete(SERVICE);
  });

  function savingEndpoint() {
    cleanups.push(registerEndpoint("/api/integrations/int-1", {
      method: "PUT",
      handler: async (event) => {
        putBody = await readBody(event);
        steps.push("put");
        return { ...flaggedIntegration(), settings: putBody?.settings ?? {} };
      },
    }));
  }

  it("saves the edited client ID before starting sign-in", async () => {
    savingEndpoint();
    const wrapper = await mountDialog();

    await wrapper.find("input#clientId").setValue("new-client");
    await findButton(wrapper, "Save").trigger("click");

    await vi.waitFor(() => expect(startOAuth).toHaveBeenCalled());
    expect(steps).toEqual(["put", "startOAuth"]);
    expect(putBody?.name).toBe("Family Calendar");
    expect(putBody?.settings).toMatchObject({ clientId: "new-client", needsReauth: true });
    expect(startOAuth).toHaveBeenCalledWith("int-1", expect.objectContaining({ clientId: "new-client" }));
  });

  it("saves before signing in from the Re-authorize button", async () => {
    savingEndpoint();
    const wrapper = await mountDialog();

    await wrapper.find("input#clientId").setValue("new-client");
    await findButton(wrapper, "Re-authorize to Select Calendars").trigger("click");

    await vi.waitFor(() => expect(startOAuth).toHaveBeenCalled());
    expect(steps).toEqual(["put", "startOAuth"]);
    expect(putBody?.settings).toMatchObject({ clientId: "new-client" });
  });

  it("shows the server message and does not start sign-in when saving fails", async () => {
    cleanups.push(registerEndpoint("/api/integrations/int-1", {
      method: "PUT",
      handler: (event) => {
        setResponseStatus(event, 400);
        return { statusCode: 400, message: "Missing required fields: Client ID" };
      },
    }));
    const wrapper = await mountDialog();

    await findButton(wrapper, "Save").trigger("click");

    await vi.waitFor(() => expect(wrapper.text()).toContain("Missing required fields: Client ID"));
    expect(startOAuth).not.toHaveBeenCalled();
  });

  it("creates the integration before starting OAuth for a new connection", async () => {
    const captured: { postBody: { settings?: JsonObject } | null } = { postBody: null };
    cleanups.push(registerEndpoint("/api/integrations", {
      method: "POST",
      handler: async (event) => {
        const body = await readBody<{ settings?: JsonObject }>(event);
        captured.postBody = body;
        steps.push("post");
        return {
          id: "int-new",
          name: "OAuth Test",
          types: ["calendar"],
          service: SERVICE,
          apiKey: null,
          baseUrl: null,
          icon: null,
          enabled: true,
          settings: body?.settings ?? {},
          createdAt: new Date("2026-11-01T00:00:00Z"),
          updatedAt: new Date("2026-11-01T00:00:00Z"),
        } satisfies Integration;
      },
    }));

    const wrapper = await mountSuspended(SettingsIntegrationDialog, {
      props: {
        integration: null,
        isOpen: true,
        existingIntegrations: [],
        connectionTestResult: null,
      },
    });
    await nextTick();
    await nextTick();

    const serviceButton = wrapper.findAll("button").find(b => b.text().includes("OAuth Test"));
    if (!serviceButton)
      throw new Error("OAuth Test service button not found");
    await serviceButton.trigger("click");
    await nextTick();
    await wrapper.find("input#clientId").setValue("client");
    await wrapper.find("input#clientSecret").setValue("secret");
    await findButton(wrapper, "Save").trigger("click");

    await vi.waitFor(() => expect(startOAuth).toHaveBeenCalled());
    expect(steps).toEqual(["post", "startOAuth"]);
    expect(captured.postBody?.settings).toMatchObject({ clientId: "client", clientSecret: "secret", needsReauth: true });
    expect(startOAuth).toHaveBeenCalledWith("int-new", expect.objectContaining({ clientId: "client" }));
    expect(sessionStorage.getItem(PENDING_OAUTH_INTEGRATION_KEY)).toBe("int-new");
  });

  it("reuses the pending integration after a cancelled OAuth attempt", async () => {
    writePendingOAuthIntegrationId("int-pending");
    cleanups.push(registerEndpoint("/api/integrations/int-pending", {
      method: "PUT",
      handler: async (event) => {
        putBody = await readBody(event);
        steps.push("put");
        return {
          id: "int-pending",
          name: "OAuth Test",
          types: ["calendar"],
          service: SERVICE,
          apiKey: null,
          baseUrl: null,
          icon: null,
          enabled: true,
          settings: putBody?.settings ?? {},
          createdAt: new Date("2026-11-01T00:00:00Z"),
          updatedAt: new Date("2026-11-01T00:00:00Z"),
        } satisfies Integration;
      },
    }));

    const wrapper = await mountSuspended(SettingsIntegrationDialog, {
      props: {
        integration: null,
        isOpen: true,
        existingIntegrations: [],
        connectionTestResult: null,
      },
    });
    await nextTick();
    await nextTick();

    const serviceButton = wrapper.findAll("button").find(b => b.text().includes("OAuth Test"));
    if (!serviceButton)
      throw new Error("OAuth Test service button not found");
    await serviceButton.trigger("click");
    await nextTick();
    await wrapper.find("input#clientId").setValue("client");
    await wrapper.find("input#clientSecret").setValue("secret");
    await findButton(wrapper, "Save").trigger("click");

    await vi.waitFor(() => expect(startOAuth).toHaveBeenCalled());
    expect(steps).toEqual(["put", "startOAuth"]);
    expect(startOAuth).toHaveBeenCalledWith("int-pending", expect.objectContaining({ clientId: "client" }));
  });

  it("ignores OAuth completion after the form session closes", async () => {
    let resolvePost: ((value: Integration) => void) | undefined;
    const postStarted = Promise.withResolvers<void>();
    const postResponse = new Promise<Integration>((resolve) => {
      resolvePost = resolve;
    });
    cleanups.push(registerEndpoint("/api/integrations", {
      method: "POST",
      handler: async () => {
        postStarted.resolve();
        return await postResponse;
      },
    }));

    const wrapper = await mountSuspended(SettingsIntegrationDialog, {
      props: {
        integration: null,
        isOpen: true,
        existingIntegrations: [],
        connectionTestResult: null,
      },
    });
    await nextTick();
    await nextTick();

    const serviceButton = wrapper.findAll("button").find(b => b.text().includes("OAuth Test"));
    if (!serviceButton)
      throw new Error("OAuth Test service button not found");
    await serviceButton.trigger("click");
    await nextTick();
    await wrapper.find("input#clientId").setValue("client");
    await wrapper.find("input#clientSecret").setValue("secret");
    await findButton(wrapper, "Save").trigger("click");
    await postStarted.promise;

    await wrapper.setProps({ isOpen: false });
    await nextTick();
    await wrapper.setProps({ isOpen: true, integration: null });
    await nextTick();

    refreshNuxtDataMock.mockClear();
    startOAuth.mockClear();

    resolvePost!({
      id: "stale-int",
      name: "OAuth Test",
      types: ["calendar"],
      service: SERVICE,
      apiKey: null,
      baseUrl: null,
      icon: null,
      enabled: true,
      settings: { clientId: "client", clientSecret: "secret", needsReauth: true },
      createdAt: new Date("2026-11-01T00:00:00Z"),
      updatedAt: new Date("2026-11-01T00:00:00Z"),
    });
    await postResponse;
    await flushPromises();

    await expect(
      vi.waitFor(() => expect(startOAuth).toHaveBeenCalled(), { timeout: 500 }),
    ).rejects.toThrow();
    expect(refreshNuxtDataMock).not.toHaveBeenCalledWith("integrations");
    expect(sessionStorage.getItem(PENDING_OAUTH_INTEGRATION_KEY)).toBe("stale-int");
  });

  it("does not overwrite a newer session pending OAuth integration ID", async () => {
    let resolvePost: ((value: Integration) => void) | undefined;
    const postStarted = Promise.withResolvers<void>();
    const postResponse = new Promise<Integration>((resolve) => {
      resolvePost = resolve;
    });
    cleanups.push(registerEndpoint("/api/integrations", {
      method: "POST",
      handler: async () => {
        postStarted.resolve();
        return await postResponse;
      },
    }));

    const wrapper = await mountSuspended(SettingsIntegrationDialog, {
      props: {
        integration: null,
        isOpen: true,
        existingIntegrations: [],
        connectionTestResult: null,
      },
    });
    await nextTick();
    await nextTick();

    const serviceButton = wrapper.findAll("button").find(b => b.text().includes("OAuth Test"));
    if (!serviceButton)
      throw new Error("OAuth Test service button not found");
    await serviceButton.trigger("click");
    await nextTick();
    await wrapper.find("input#clientId").setValue("client");
    await wrapper.find("input#clientSecret").setValue("secret");
    await findButton(wrapper, "Save").trigger("click");
    await postStarted.promise;

    await wrapper.setProps({ isOpen: false });
    await nextTick();
    writePendingOAuthIntegrationId("newer-int");
    await wrapper.setProps({ isOpen: true, integration: null });
    await nextTick();

    resolvePost!({
      id: "stale-int",
      name: "OAuth Test",
      types: ["calendar"],
      service: SERVICE,
      apiKey: null,
      baseUrl: null,
      icon: null,
      enabled: true,
      settings: { clientId: "client", clientSecret: "secret", needsReauth: true },
      createdAt: new Date("2026-11-01T00:00:00Z"),
      updatedAt: new Date("2026-11-01T00:00:00Z"),
    });
    await postResponse;
    await flushPromises();

    expect(sessionStorage.getItem(PENDING_OAUTH_INTEGRATION_KEY)).toBe("newer-int");
    expect(startOAuth).not.toHaveBeenCalled();
  });
});

describe("SettingsIntegrationDialog user prune race", () => {
  const ICAL_SERVICE = "iCal";
  const alex = {
    id: "user-alex",
    name: "E2E Prune Alex",
    email: "e2e-prune-alex@example.com",
    avatar: null,
    color: "#06b6d4",
    todoOrder: 0,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-01T00:00:00Z"),
  };
  const jordan = {
    id: "user-jordan",
    name: "E2E Prune Jordan",
    email: "e2e-prune-jordan@example.com",
    avatar: null,
    color: "#f97316",
    todoOrder: 1,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-01T00:00:00Z"),
  };

  const icalConfig: IntegrationConfig = {
    service: ICAL_SERVICE,
    label: "iCal ICS Feed",
    defaultName: "iCal",
    types: [{ type: "calendar", syncInterval: 10, capabilities: ["get_events"] }],
    settingsFields: [
      {
        key: "baseUrl",
        label: "URL",
        type: "url",
        placeholder: "https://example.com/calendar.ics",
        required: true,
      },
      {
        key: "user",
        label: "User",
        type: "text",
        required: false,
      },
      {
        key: "eventColor",
        label: "Event Color",
        type: "color",
        placeholder: "#06b6d4",
        required: false,
      },
      {
        key: "useUserColors",
        label: "Use User Profile Colors",
        type: "boolean",
        required: false,
      },
    ],
    icon: "i-lucide-calendar",
    dialogFields: [],
  };

  let releaseUsersRefresh = () => {};
  let usersRefreshGate = Promise.resolve();

  beforeEach(() => {
    usersRefreshGate = new Promise<void>((resolve) => {
      releaseUsersRefresh = resolve;
    });
    refreshNuxtDataMock.mockReset();
    refreshNuxtDataMock.mockImplementation(async (key?: string) => {
      if (key === "users") {
        await usersRefreshGate;
        const { data } = useNuxtData("users");
        data.value = [alex, jordan];
      }
    });
    clearPendingOAuthIntegrationId();
    integrationRegistry.set(ICAL_SERVICE, icalConfig);
    const { data } = useNuxtData("users");
    data.value = [alex];
  });

  afterEach(() => {
    releaseUsersRefresh();
    integrationRegistry.delete(ICAL_SERVICE);
    clearPendingOAuthIntegrationId();
  });

  it("preserves assigned users until the open-time users refresh succeeds", async () => {
    const wrapper = await mountSuspended(SettingsIntegrationDialog, {
      props: {
        integration: {
          id: "int-prune",
          name: "School calendar",
          types: ["calendar"],
          service: ICAL_SERVICE,
          apiKey: null,
          baseUrl: "https://www.1823.gov.hk/common/ical/en.ics",
          icon: null,
          enabled: true,
          settings: {
            user: [alex.id, jordan.id],
            useUserColors: true,
            eventColor: "#06b6d4",
          },
          createdAt: new Date("2026-11-01T00:00:00Z"),
          updatedAt: new Date("2026-11-01T00:00:00Z"),
        },
        isOpen: true,
        existingIntegrations: [],
        connectionTestResult: null,
      },
    });
    await nextTick();
    await nextTick();
    await flushPromises();

    await findButton(wrapper, "Save").trigger("click");
    await flushPromises();

    const saved = wrapper.emitted("save")?.at(-1)?.[0] as {
      settings?: { user?: string[] }
    } | undefined;
    expect(saved?.settings?.user).toEqual([alex.id, jordan.id]);

    releaseUsersRefresh();
    await flushPromises();
  });
});
