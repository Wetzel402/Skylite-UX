import { consola } from "consola";
import ical from "ical.js";

import type { CalendarEvent } from "~/types/calendar";
import type {
  Integration,
  ShoppingListWithItemsAndCount,
  TodoColumn,
  TodoWithUser,
  User,
} from "~/types/database";
import type { IntegrationService } from "~/types/integrations";

import {
  demoIntegrationUsesFakeService,
  isDemoMode,
  registerDemoIntegrationServices,
} from "~/lib/demo";
import { setBrowserTimezone, setTimezoneRegistered } from "~/types/global";
import {
  bootstrapIntegrationRegistry,
  createIntegrationService,
  formatIntegrationLabel,
  integrationNeedsReauth,
  integrationRegistry,
} from "~/types/integrations";
import { isValidTimezone } from "~/types/ui";

type ICalDesign = {
  design?: {
    strict?: boolean;
  };
};

const icalWithDesign = ical as unknown as ICalDesign;

if (icalWithDesign.design) {
  icalWithDesign.design.strict = false;
}

export const integrationServices = shallowReactive(new Map<string, IntegrationService>());

async function startClientIntegrationServices(integrations: Integration[]) {
  const enabledIntegrations = integrations.filter(integration => integration.enabled);
  consola.debug(`AppInit: Found ${enabledIntegrations.length} enabled integrations`);

  for (const integration of enabledIntegrations) {
    if (integrationNeedsReauth(integration)) {
      consola.debug(`AppInit: Skipping ${formatIntegrationLabel(integration)} until it is re-authorized`);
      continue;
    }

    consola.debug(`AppInit: Processing integration: ${formatIntegrationLabel(integration)} [${integration.types.join(", ")}]`);

    try {
      const service = await createIntegrationService(integration);
      if (!service) {
        consola.warn(`AppInit: Failed to create service for ${formatIntegrationLabel(integration)}`);
        continue;
      }

      await service.initialize();
      integrationServices.set(integration.id, service);
      consola.debug(`AppInit: Service initialized and stored for ${formatIntegrationLabel(integration)}`);
    }
    catch (err) {
      consola.error(`AppInit: Error processing integration ${formatIntegrationLabel(integration)}:`, err);
    }
  }

  consola.debug(`AppInit: Initialized ${integrationServices.size} integration services.`);
}

export default defineNuxtPlugin(async () => {
  consola.start("AppInit: Starting up...");

  const config = useRuntimeConfig();
  const configuredTimezone = typeof config.public.tz === "string" ? config.public.tz : "";
  const visitorTimezone = import.meta.client
    ? Intl.DateTimeFormat().resolvedOptions().timeZone
    : undefined;
  const browserTimezone = isDemoMode() && visitorTimezone && isValidTimezone(visitorTimezone)
    ? visitorTimezone
    : configuredTimezone;

  if (browserTimezone && isValidTimezone(browserTimezone)) {
    consola.debug(
      "AppInit: Using timezone:",
      browserTimezone,
      "on",
      import.meta.server ? "server" : "client",
    );
    setTimezoneRegistered(true);
    setBrowserTimezone(browserTimezone);
  }
  else {
    consola.warn(
      "AppInit: Invalid timezone, calendar will use UTC:",
      browserTimezone,
    );
    setTimezoneRegistered(false);
  }

  bootstrapIntegrationRegistry();
  consola.debug(
    `AppInit: Registered ${integrationRegistry.size} integrations`,
  );

  try {
    const [_usersResult, _currentUserResult, integrationsResult]
      = await Promise.all([
        useAsyncData("users", () => $fetch<User[]>("/api/users"), {
          server: true,
          lazy: false,
        }),

        useAsyncData("current-user", () => Promise.resolve(null), {
          server: false,
          lazy: false,
        }),

        useAsyncData(
          "integrations",
          () => $fetch<Integration[]>("/api/integrations"),
          {
            server: true,
            lazy: false,
          },
        ),
      ]);

    consola.debug("AppInit: Core dependencies loaded successfully");

    const [
      _localCalendarResult,
      _localTodosResult,
      _localShoppingResult,
      _todoColumnsResult,
    ] = await Promise.all([
      useAsyncData(
        "calendar-events",
        () => $fetch<CalendarEvent[]>("/api/calendar-events"),
        {
          server: true,
          lazy: false,
        },
      ),

      useAsyncData("todos", () => $fetch<TodoWithUser[]>("/api/todos"), {
        server: true,
        lazy: false,
      }),

      useAsyncData(
        "native-shopping-lists",
        () => $fetch<ShoppingListWithItemsAndCount[]>("/api/shopping-lists"),
        {
          server: true,
          lazy: false,
        },
      ),

      useAsyncData(
        "todo-columns",
        () => $fetch<TodoColumn[]>("/api/todo-columns"),
        {
          server: true,
          lazy: false,
        },
      ),
    ]);

    consola.debug("AppInit: Local data loaded successfully");

    if (import.meta.client && integrationsResult.data.value) {
      if (isDemoMode()) {
        registerDemoIntegrationServices(integrationServices);
        const liveIntegrations = integrationsResult.data.value.filter(
          integration => !demoIntegrationUsesFakeService(integration),
        );
        void startClientIntegrationServices(liveIntegrations);
      }
      else {
        void startClientIntegrationServices(integrationsResult.data.value);
      }
    }
  }
  catch (error) {
    consola.error("AppInit: Error pre-loading data:", error);
  }
});
