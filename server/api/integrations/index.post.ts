import { consola } from "consola";
import { createError, defineEventHandler, readBody } from "h3";

import prisma from "~/lib/prisma";
import {
  getMissingRequiredFields,
  integrationRegistry,
  isValidIntegrationTypes,
} from "~/types/integrations";

import { sanitizeIntegration } from "../../../shared/sanitizeIntegration";
import { toPublicError } from "../../utils/errors";
import { normalizeWebcalUrl } from "../../utils/icalUrl";
import { getConnectionTestError } from "../../utils/integrationConnection";

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);
    const { name, types, service, apiKey, icon, enabled, settings } = body;
    let baseUrl = body.baseUrl;
    if (baseUrl && typeof baseUrl === "string") {
      baseUrl = normalizeWebcalUrl(baseUrl);
    }

    consola.debug(`Server: Looking for integration config: ${service}`);
    consola.debug(`Server: Registry size: ${integrationRegistry.size}`);
    consola.debug(`Server: Registry keys: ${Array.from(integrationRegistry.keys()).join(", ")}`);

    const integrationConfig = integrationRegistry.get(service);

    if (!integrationConfig) {
      throw createError({
        statusCode: 400,
        message: `Unsupported integration service: ${service}`,
      });
    }

    if (!isValidIntegrationTypes(integrationConfig, types)) {
      throw createError({
        statusCode: 400,
        message: `Invalid integration types for ${service}: ${JSON.stringify(types)}`,
      });
    }

    const missingFields = getMissingRequiredFields(integrationConfig, { apiKey, baseUrl, name, service, settings });
    if (missingFields.length > 0) {
      throw createError({
        statusCode: 400,
        message: `Missing required fields: ${missingFields.join(", ")}`,
      });
    }

    const connectionError = await getConnectionTestError(integrationConfig, { types, service, apiKey, baseUrl, name, icon, settings });
    if (connectionError) {
      throw createError({ statusCode: 400, message: connectionError });
    }

    const integration = await prisma.integration.create({
      data: {
        name,
        types,
        service,
        apiKey,
        baseUrl,
        icon,
        enabled,
        settings,
      },
    });

    return sanitizeIntegration(integration);
  }
  catch (error: unknown) {
    consola.error("Integrations index post: Error creating integration:", error);
    throw toPublicError(error, "Failed to create integration");
  }
});
