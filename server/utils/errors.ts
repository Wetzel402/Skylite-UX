import type { H3Error, H3Event } from "h3";

import { createError, isError, setResponseHeader } from "h3";
import { Buffer } from "node:buffer";

const PROXY_MEDIA_TYPES = new Set([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function unexpectedResponseError(serviceLabel: string): H3Error {
  return createError({ statusCode: 502, message: `${serviceLabel} returned an unexpected response` });
}

function isJsonMediaType(mediaType: string): boolean {
  return mediaType === "application/json" || mediaType.endsWith("+json");
}

export function toPublicError(error: unknown, message: string, statusCode = 500): H3Error {
  if (isError(error))
    return error;
  return createError({ statusCode, message });
}

export function toLoggableError(error: unknown) {
  if (!error || typeof error !== "object")
    return { message: String(error) };

  const err = error as {
    message?: unknown;
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown; data?: unknown };
  };

  return {
    ...(typeof err.message === "string" ? { message: err.message } : {}),
    ...(err.code !== undefined ? { code: err.code } : {}),
    ...(err.status !== undefined ? { status: err.status } : {}),
    ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
    ...(err.response?.status !== undefined ? { responseStatus: err.response.status } : {}),
    ...(err.response?.data !== undefined ? { response: err.response.data } : {}),
  };
}

export function assertSafeProxyPath(path: string): void {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  }
  catch {
    throw createError({ statusCode: 400, message: "Invalid path" });
  }
  if (decoded.split(/[/\\]/).some(segment => segment === "." || segment === ".."))
    throw createError({ statusCode: 400, message: "Invalid path" });
}

export function toProxyQueryString(query: Record<string, unknown>): string {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    (Array.isArray(value) ? value : [value]).forEach((item) => {
      if (item !== undefined && item !== null)
        params.append(key, String(item));
    });
  });
  const queryString = params.toString();
  return queryString ? `?${queryString}` : "";
}

export async function sendProxyBinary(event: H3Event, response: Response): Promise<Buffer> {
  const rawType = response.headers.get("content-type") || "";
  const mediaType = rawType.split(";", 1)[0]?.trim().toLowerCase() || "";
  if (!PROXY_MEDIA_TYPES.has(mediaType)) {
    void response.body?.cancel();
    throw createError({
      statusCode: 415,
      message: "Unsupported media type",
    });
  }

  setResponseHeader(event, "content-type", mediaType);
  setResponseHeader(event, "x-content-type-options", "nosniff");
  setResponseHeader(event, "cache-control", "private, max-age=86400");
  return Buffer.from(await response.arrayBuffer());
}

export async function readProxyJson(event: H3Event, response: Response, serviceLabel: string): Promise<unknown> {
  const text = await response.text();
  if (!text)
    return null;
  const rawType = response.headers.get("content-type") || "";
  const mediaType = rawType.split(";", 1)[0]?.trim().toLowerCase() || "";
  if (!isJsonMediaType(mediaType))
    throw unexpectedResponseError(serviceLabel);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  }
  catch {
    throw unexpectedResponseError(serviceLabel);
  }
  if (parsed !== null && typeof parsed !== "object")
    throw unexpectedResponseError(serviceLabel);
  setResponseHeader(event, "content-type", "application/json");
  setResponseHeader(event, "x-content-type-options", "nosniff");
  return parsed;
}
