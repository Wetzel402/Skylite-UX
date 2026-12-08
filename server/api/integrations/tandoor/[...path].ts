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
      service: "tandoor",
      enabled: true,
    },
  });

  if (!integration || !integration.baseUrl) {
    throw createError({
      statusCode: 404,
      message: "Tandoor integration not found or not configured",
    });
  }

  const baseUrl = integration.baseUrl.endsWith("/") ? integration.baseUrl.slice(0, -1) : integration.baseUrl;
  const isMedia = path.startsWith("media/");

  const { integrationId: _, ...restQuery } = query;
  const url = isMedia
    ? `${baseUrl}/${path}${toProxyQueryString(restQuery)}`
    : `${baseUrl}/api/${path.replace(/\/+$/, "")}/${toProxyQueryString(restQuery)}`;

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Host": "localhost",
    };

    if (integration.apiKey) {
      headers.Authorization = `Bearer ${integration.apiKey}`;
    }

    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      const errorText = await response.text();
      consola.error("Integrations Tandoor: API error response:", errorText);
      throw createError({
        statusCode: response.status,
        message: `Tandoor API error: ${response.statusText}`,
      });
    }

    if (isMedia)
      return await sendProxyBinary(event, response);

    return await readProxyJson(event, response, "Tandoor");
  }
  catch (error: unknown) {
    consola.error("Integrations Tandoor: Error proxying request to Tandoor:", error);
    throw toPublicError(error, "Failed to proxy request to Tandoor");
  }
});
