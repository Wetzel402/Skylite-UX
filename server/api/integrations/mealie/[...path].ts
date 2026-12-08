import { consola } from "consola";
import { createError, defineEventHandler, getQuery, readBody } from "h3";

import prisma from "~/lib/prisma";

import { assertSafeProxyPath, readProxyJson, sendProxyBinary, toProxyQueryString, toPublicError } from "../../../utils/errors";

export default defineEventHandler(async (event) => {
  const pathParts = event.context.params?.path;
  if (!pathParts) {
    throw createError({
      statusCode: 400,
      message: "Invalid path",
    });
  }

  const path = Array.isArray(pathParts) ? pathParts.join("/") : pathParts;
  assertSafeProxyPath(path);

  const method = event.method;
  const query = getQuery(event);
  const body = method !== "GET" ? await readBody(event) : undefined;

  if (method === "POST" && !body) {
    throw createError({
      statusCode: 400,
      message: "Request body is required for POST requests",
    });
  }

  const integrationId = query.integrationId;
  if (typeof integrationId !== "string" || !integrationId) {
    throw createError({
      statusCode: 400,
      message: "integrationId query parameter is required",
    });
  }

  const integration = await prisma.integration.findFirst({
    where: {
      id: integrationId,
      service: "mealie",
      enabled: true,
    },
  });

  if (!integration?.apiKey || !integration.baseUrl) {
    throw createError({
      statusCode: 404,
      message: "Mealie integration not found or not configured",
    });
  }

  const baseUrl = integration.baseUrl.endsWith("/") ? integration.baseUrl : `${integration.baseUrl}/`;

  const { integrationId: _, ...restQuery } = query;
  const url = `${baseUrl}${path}${toProxyQueryString(restQuery)}`;

  try {
    const response = await fetch(url, {
      method,
      headers: {
        "Authorization": `Bearer ${integration.apiKey}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      throw createError({
        statusCode: response.status,
        message: `Mealie API error: ${response.statusText}`,
      });
    }

    if (path.startsWith("api/media/"))
      return await sendProxyBinary(event, response);

    return await readProxyJson(event, response, "Mealie");
  }
  catch (error: unknown) {
    consola.error("Integrations Mealie: Error proxying to Mealie:", error);
    throw toPublicError(error, "Failed to proxy request to Mealie");
  }
});
