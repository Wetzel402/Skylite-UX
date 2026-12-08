import { consola } from "consola";
import { createError, defineEventHandler, readBody } from "h3";

import type { Integration } from "~/types/database";

import prisma from "~/lib/prisma";
import { formatIntegrationLabel } from "~/types/integrations";

import { setupIntegrationSync } from "../../plugins/02.syncManager";
import { toLoggableError, toPublicError } from "../../utils/errors";

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);
    const integrationId = body?.integrationId;

    if (typeof integrationId !== "string" || !integrationId) {
      throw createError({
        statusCode: 400,
        message: "integrationId is required",
      });
    }

    const integration = await prisma.integration.findUnique({
      where: { id: integrationId },
    });

    if (!integration) {
      throw createError({
        statusCode: 404,
        message: "Integration not found",
      });
    }

    if (!integration.enabled) {
      throw createError({
        statusCode: 400,
        message: "Integration is not enabled",
      });
    }

    consola.debug(`Sync Trigger: Triggering manual sync for integration ${formatIntegrationLabel(integration)}`);

    const outcome = await setupIntegrationSync(integration as Integration, true);

    if (outcome === "superseded") {
      consola.info(`Sync Trigger: Manual sync for integration ${formatIntegrationLabel(integration)} was superseded by another setup`);
      return {
        success: false,
        superseded: true,
        message: "A newer sync setup replaced this request",
        integrationId,
      };
    }

    if (outcome === "skipped_reauth") {
      return {
        success: false,
        needsReauth: true,
        message: "Integration requires re-authorization before syncing",
        integrationId,
      };
    }

    consola.debug(`Sync Trigger: Successfully triggered sync for integration ${formatIntegrationLabel(integration)}`);

    return {
      success: true,
      message: "Integration sync triggered successfully",
      integrationId,
    };
  }
  catch (error) {
    consola.error("Sync Trigger: Failed to trigger integration sync:", toLoggableError(error));
    throw toPublicError(error, "Failed to trigger integration sync");
  }
});
