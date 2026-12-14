const SERVER_ONLY_SETTINGS_KEYS = ["clientSecret", "accessToken", "tokenExpiry", "oauthAttemptId"] as const;
const FORCED_SERVER_SETTINGS_KEYS = ["accessToken", "tokenExpiry", "oauthAttemptId"] as const;

type SanitizableIntegration = {
  id: string;
  name: string;
  types: string[];
  service: string;
  icon: string | null;
  enabled: boolean;
  settings: unknown;
  createdAt: Date;
  updatedAt: Date;
};

type UserAssignable = {
  user?: unknown;
  useUserColors?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function withoutUsers<T extends UserAssignable>(
  entry: T,
  shouldRemove: (userId: string) => boolean,
): T | null {
  if (!Array.isArray(entry.user))
    return null;

  const user = entry.user.filter(id => !(typeof id === "string" && shouldRemove(id)));
  if (user.length === entry.user.length)
    return null;

  return {
    ...entry,
    user,
    ...(user.length === 0 && { useUserColors: false }),
  };
}

function mapSettingsUsers(
  settings: unknown,
  shouldRemove: (userId: string) => boolean,
): Record<string, unknown> | null {
  if (!isRecord(settings))
    return null;

  let changed = false;
  let result = { ...settings };

  const topLevel = withoutUsers(result, shouldRemove);
  if (topLevel) {
    result = topLevel;
    changed = true;
  }

  if (Array.isArray(result.calendars)) {
    result.calendars = result.calendars.map((calendar: unknown) => {
      if (!isRecord(calendar))
        return calendar;
      const cleaned = withoutUsers(calendar as UserAssignable, shouldRemove);
      if (!cleaned)
        return calendar;
      changed = true;
      return cleaned;
    });
  }

  return changed ? result : null;
}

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

export function sanitizeIntegration(integration: SanitizableIntegration) {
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

export function removeUserFromSettings(
  settings: unknown,
  userId: string,
): Record<string, unknown> | null {
  return mapSettingsUsers(settings, id => id === userId);
}

export function removeMissingUsersFromSettings(
  settings: unknown,
  existingUserIds: ReadonlySet<string>,
): Record<string, unknown> | null {
  return mapSettingsUsers(settings, id => !existingUserIds.has(id));
}

export function filterExistingUserIds<T>(
  value: T,
  existingUserIds: ReadonlySet<string>,
): T | string[] {
  if (!Array.isArray(value))
    return value;
  return value.filter((id): id is string => typeof id === "string" && existingUserIds.has(id));
}
