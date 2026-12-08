import { consola } from "consola";
import { createError, defineEventHandler, readBody } from "h3";

import type { Integration } from "~/types/database";

import { formatIntegrationLabel } from "~/types/integrations";

import { setupIntegrationSync } from "../../plugins/02.syncManager";

export default defineEventHandler(async (event) => {
  try {
    const integration = await readBody<Integration>(event);

    consola.debug(`Sync Register: Registering integration for sync: ${formatIntegrationLabel(integration)}`);

    const outcome = await setupIntegrationSync(integration);

    if (outcome === "superseded") {
      consola.info(`Sync Register: Registration for integration ${formatIntegrationLabel(integration)} was superseded by another setup`);
      return {
        success: false,
        superseded: true,
        message: "A newer sync setup replaced this request",
      };
    }

    if (outcome === "skipped_reauth") {
      return {
        success: false,
        needsReauth: true,
        message: "Integration requires re-authorization before syncing",
      };
    }

    consola.debug(`Sync Register: Successfully registered integration for sync: ${formatIntegrationLabel(integration)}`);

    return { success: true, message: "Integration registered for sync" };
  }
  catch (error) {
    consola.error("Sync Register: Failed to register integration for sync:", error);
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to register integration for sync",
    });
  }
});
