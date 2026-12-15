import { consola } from "consola";
import { createError, defineEventHandler, readBody } from "h3";

import prisma from "~/lib/prisma";
import {
  getMissingRequiredFields,
  integrationRegistry,
  isValidIntegrationTypes,
} from "~/types/integrations";

import { preserveServerOnlySettings, sanitizeIntegration } from "../../../shared/sanitizeIntegration";
import { toPublicError } from "../../utils/errors";
import { normalizeWebcalUrl } from "../../utils/icalUrl";
import { getConnectionTestError } from "../../utils/integrationConnection";
import { removeMissingUsersFromSettings } from "../../utils/sanitizeIntegration";

export default defineEventHandler(async (event) => {
  try {
    const id = event.context.params?.id;
    if (!id) {
      throw createError({
        statusCode: 400,
        message: "Integration ID is required",
      });
    }

    const body = await readBody(event);
    const { name, types, service, apiKey, icon, enabled, settings } = body;
    if (settings !== undefined && (settings === null || typeof settings !== "object" || Array.isArray(settings))) {
      throw createError({ statusCode: 400, message: "Settings must be an object" });
    }
    let baseUrl = body.baseUrl;
    if (baseUrl && typeof baseUrl === "string") {
      baseUrl = normalizeWebcalUrl(baseUrl);
    }
    let preservedSettings = settings;
    const needsConnectionTest = Boolean(apiKey || baseUrl || settings);
    const currentIntegration = await prisma.integration.findUnique({ where: { id } });
    if (!currentIntegration) {
      throw createError({
        statusCode: 404,
        message: "Integration not found",
      });
    }

    if (service !== undefined && service !== currentIntegration.service) {
      throw createError({
        statusCode: 400,
        message: "Integration service cannot be changed",
      });
    }

    if (types !== undefined) {
      const typesService = currentIntegration.service;
      const typesConfig = typesService ? integrationRegistry.get(typesService) : undefined;
      if (!typesConfig || !isValidIntegrationTypes(typesConfig, types)) {
        throw createError({
          statusCode: 400,
          message: `Invalid integration types for ${typesService}: ${JSON.stringify(types)}`,
        });
      }
    }

    if (needsConnectionTest) {
      const updatedData = {
        ...currentIntegration,
        ...(name && { name }),
        ...(types && { types }),
        ...(service && { service }),
        ...(apiKey && { apiKey }),
        ...(baseUrl && { baseUrl }),
        ...(icon !== undefined && { icon }),
        ...(enabled !== undefined && { enabled }),
        ...(settings && { settings }),
      };

      if (settings && typeof settings === "object") {
        preservedSettings = preserveServerOnlySettings(
          settings as Record<string, unknown>,
          currentIntegration.settings as Record<string, unknown> | null,
        );
        updatedData.settings = preservedSettings;
      }

      const integrationConfig = integrationRegistry.get(updatedData.service);

      if (integrationConfig) {
        if (types || service) {
          const missingFields = getMissingRequiredFields(integrationConfig, updatedData);
          if (missingFields.length > 0) {
            throw createError({
              statusCode: 400,
              message: `Missing required fields: ${missingFields.join(", ")}`,
            });
          }
        }

        const connectionError = await getConnectionTestError(integrationConfig, updatedData);
        if (connectionError) {
          throw createError({ statusCode: 400, message: connectionError });
        }
      }
    }

    const updateData = {
      ...(name && { name }),
      ...(types && { types }),
      ...(service && { service }),
      ...(apiKey && { apiKey }),
      ...(baseUrl && { baseUrl }),
      ...(icon !== undefined && { icon }),
      ...(enabled !== undefined && { enabled }),
    };

    if (settings && typeof settings === "object") {
      const integration = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM integrations WHERE id = ${id} FOR UPDATE`;
        const latestIntegration = await tx.integration.findUnique({
          where: { id },
          select: { settings: true },
        });
        if (!latestIntegration) {
          throw createError({
            statusCode: 404,
            message: "Integration not found",
          });
        }
        const lockedSettings = preserveServerOnlySettings(
          settings as Record<string, unknown>,
          latestIntegration.settings as Record<string, unknown> | null,
        );
        const referencesUsers = Array.isArray(lockedSettings.user)
          || (Array.isArray(lockedSettings.calendars)
            && lockedSettings.calendars.some(calendar =>
              Boolean(calendar) && typeof calendar === "object" && Array.isArray((calendar as { user?: unknown }).user),
            ));
        let cleanedSettings: typeof lockedSettings | null = null;
        if (referencesUsers) {
          const users = await tx.user.findMany({ select: { id: true } });
          cleanedSettings = removeMissingUsersFromSettings(
            lockedSettings,
            new Set(users.map(user => user.id)),
          );
        }
        return tx.integration.update({
          where: { id },
          data: {
            ...updateData,
            settings: cleanedSettings ?? lockedSettings,
          },
        });
      });
      return sanitizeIntegration(integration);
    }

    const integration = await prisma.integration.update({
      where: { id },
      data: updateData,
    });

    return sanitizeIntegration(integration);
  }
  catch (error: unknown) {
    consola.error("Integrations id put: Error updating integration:", error);
    throw toPublicError(error, "Failed to update integration");
  }
});
