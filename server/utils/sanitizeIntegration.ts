import type { Integration } from "@prisma/client";

const SERVER_ONLY_SETTINGS_KEYS = ["clientSecret", "accessToken", "tokenExpiry", "oauthAttemptId"] as const;
const FORCED_SERVER_SETTINGS_KEYS = ["accessToken", "tokenExpiry", "oauthAttemptId"] as const;

export function sanitizeSettings(settings: unknown) {
  if (!settings || typeof settings !== "object")
    return settings;

  const sanitized = { ...settings } as Record<string, unknown>;

  for (const key of SERVER_ONLY_SETTINGS_KEYS)
    delete sanitized[key];

  return sanitized;
}

export function preserveServerOnlySettings(
  newSettings: Record<string, unknown>,
  currentSettings: Record<string, unknown> | null,
) {
  const preserved = { ...newSettings };

  for (const key of FORCED_SERVER_SETTINGS_KEYS) {
    if (currentSettings?.[key] !== undefined)
      preserved[key] = currentSettings[key];
    else
      delete preserved[key];
  }

  if (!preserved.clientSecret && currentSettings?.clientSecret !== undefined)
    preserved.clientSecret = currentSettings.clientSecret;

  return preserved;
}

export function sanitizeIntegration(integration: Integration) {
  return {
    id: integration.id,
    name: integration.name,
    types: integration.types,
    service: integration.service,
    icon: integration.icon,
    enabled: integration.enabled,
    settings: sanitizeSettings(integration.settings),
    createdAt: integration.createdAt,
    updatedAt: integration.updatedAt,
  };
}
