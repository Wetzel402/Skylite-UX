import { consola } from "consola";

import prisma from "~/lib/prisma";
import { formatIntegrationLabel } from "~/types/integrations";

import { syncManager } from "../../plugins/02.syncManager";

export default defineEventHandler(async (event) => {
  try {
    const integrationId = getRouterParam(event, "id");

    if (!integrationId) {
      throw createError({
        statusCode: 400,
        message: "Integration ID is required",
      });
    }

    const integration = await prisma.integration.delete({
      where: { id: integrationId },
    });

    syncManager.clearIntegrationSync(integrationId, { dropPendingImmediate: true });

    consola.debug(`Integrations Delete: Successfully deleted integration ${formatIntegrationLabel(integration)}`);
    return { success: true };
  }
  catch (error) {
    throw createError({
      statusCode: 500,
      message: `Failed to delete integration: ${error}`,
    });
  }
});
