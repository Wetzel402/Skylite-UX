import type { Integration } from "@prisma/client";

import { consola } from "consola";
import { createError } from "h3";
import ical from "ical.js";

import type { CalendarEvent } from "~/types/calendar";

import prisma from "~/lib/prisma";
import { isApiError } from "~/types/errors";
import { formatIntegrationLabel } from "~/types/integrations";

import type { ICalEvent } from "../../../app/types/calendar";
import type { GoogleCalendarEvent } from "./types";

import { toLoggableError } from "../../utils/errors";
import { parseRRuleString } from "../../utils/rrule";
import { GoogleCalendarServerService } from "./client";

export { isGoogleCalendarNotFoundError } from "./client";

type GoogleOAuthAttempt = {
  integrationId: string;
  redirectUri: string;
  expiresAt: number;
};

const GOOGLE_REAUTH_MESSAGE = "Google Calendar authentication expired. Please re-authorize in Settings.";
const GOOGLE_OAUTH_ATTEMPT_TTL_MS = 600_000;
const googleOAuthAttempts = new Map<string, GoogleOAuthAttempt>();

function pruneExpiredGoogleOAuthAttempts(now = Date.now()) {
  for (const [nonce, attempt] of googleOAuthAttempts) {
    if (attempt.expiresAt < now)
      googleOAuthAttempts.delete(nonce);
  }
}

async function withLockedIntegrationSettings<T>(
  id: string,
  apply: (
    tx: typeof prisma,
    existing: Integration,
    currentSettings: Record<string, unknown>,
  ) => Promise<T>,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM integrations WHERE id = ${id} FOR UPDATE`;
    const existing = await tx.integration.findUnique({ where: { id } });
    if (!existing)
      return;
    const currentSettings = (existing.settings as Record<string, unknown>) || {};
    return apply(tx as typeof prisma, existing, currentSettings);
  });
}

function isCurrentGoogleAccessCredentialVersion(
  currentSettings: Record<string, unknown>,
  usedAccessCredentials: {
    accessToken?: string | null;
    tokenExpiry?: number | null;
  },
) {
  return (currentSettings.accessToken ?? null) === (usedAccessCredentials.accessToken ?? null)
    && (currentSettings.tokenExpiry ?? null) === (usedAccessCredentials.tokenExpiry ?? null);
}

function advancesGoogleAccessCredentialVersion(
  currentSettings: Record<string, unknown>,
  nextAccessCredentials: {
    accessToken: string;
    tokenExpiry: number;
  },
) {
  const currentExpiry = (currentSettings.tokenExpiry as number | null | undefined) ?? null;
  if (currentExpiry == null)
    return true;
  if (nextAccessCredentials.tokenExpiry !== currentExpiry)
    return nextAccessCredentials.tokenExpiry > currentExpiry;
  const currentToken = (currentSettings.accessToken as string | null | undefined) ?? null;
  return currentToken !== nextAccessCredentials.accessToken;
}

export function saveGoogleOAuthAttempt(
  nonce: string,
  attempt: {
    integrationId: string;
    redirectUri: string;
  },
) {
  const now = Date.now();
  pruneExpiredGoogleOAuthAttempts(now);
  googleOAuthAttempts.set(nonce, {
    integrationId: attempt.integrationId,
    redirectUri: attempt.redirectUri,
    expiresAt: now + GOOGLE_OAUTH_ATTEMPT_TTL_MS,
  });
}

export function takeGoogleOAuthAttempt(nonce: string) {
  const now = Date.now();
  pruneExpiredGoogleOAuthAttempts(now);
  const attempt = googleOAuthAttempts.get(nonce);
  googleOAuthAttempts.delete(nonce);
  if (!attempt || attempt.expiresAt < now)
    return null;
  return {
    integrationId: attempt.integrationId,
    redirectUri: attempt.redirectUri,
  };
}

export function clearGoogleOAuthAttempts() {
  googleOAuthAttempts.clear();
}

export function hasGoogleOAuthAttempt(nonce: string) {
  return googleOAuthAttempts.has(nonce);
}

export async function beginGoogleOAuthAttempt(
  nonce: string,
  attempt: {
    integrationId: string;
    redirectUri: string;
  },
) {
  const started = await withLockedIntegrationSettings(attempt.integrationId, async (tx, _existing, currentSettings) => {
    const clientId = currentSettings.clientId;
    if (typeof clientId !== "string" || !clientId) {
      throw createError({
        statusCode: 400,
        message: "Google client ID is required to start OAuth",
      });
    }

    await tx.integration.update({
      where: { id: attempt.integrationId },
      data: {
        settings: {
          ...currentSettings,
          oauthAttemptId: nonce,
        },
      },
    });

    return { clientId };
  });
  if (!started)
    return started;
  saveGoogleOAuthAttempt(nonce, attempt);
  return started;
}

function parseGoogleEventDate(dateTime?: string, date?: string): Date | null {
  const raw = dateTime || date;
  if (!raw)
    return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function convertToCalendarEvent(
  event: GoogleCalendarEvent,
  integrationId: string,
  calendarId?: string,
): CalendarEvent | null {
  if (event.status === "cancelled")
    return null;

  const start = parseGoogleEventDate(event.start?.dateTime, event.start?.date);
  const end = parseGoogleEventDate(event.end?.dateTime, event.end?.date) ?? start;
  if (!start || !end)
    return null;

  const isAllDay = !event.start?.dateTime && !!event.start?.date;

  const rrule = event.recurrence && event.recurrence.length > 0
    ? parseRRuleString(event.recurrence[0] || "")
    : undefined;

  let icalEvent: ICalEvent | undefined;

  if (rrule) {
    const startTime = ical.Time.fromJSDate(start, true);
    const endTime = ical.Time.fromJSDate(end, true);

    icalEvent = {
      type: "VEVENT",
      uid: event.id,
      summary: event.summary || "",
      description: event.description,
      location: event.location,
      dtstart: startTime.toString(),
      dtend: endTime.toString(),
      rrule,
    };
  }

  return {
    id: event.id,
    title: event.summary || "",
    description: event.description || "",
    start,
    end,
    allDay: isAllDay,
    location: event.location,
    integrationId,
    calendarId: calendarId ?? event.calendarId,
    ical_event: icalEvent,
  };
}

export async function findGoogleCalendarIntegration(integrationId: string): Promise<Integration> {
  const integration = await prisma.integration.findFirst({
    where: {
      id: integrationId,
      types: { has: "calendar" },
      service: "google",
      enabled: true,
    },
  });

  if (!integration) {
    throw createError({
      statusCode: 404,
      message: "Google Calendar integration not found or not configured",
    });
  }

  return integration;
}

function isGoogleRefreshTokenRevoked(error: unknown): boolean {
  if (!isApiError(error))
    return false;
  const data = error.response?.data as { error?: unknown } | undefined;
  return data?.error === "invalid_grant" || Boolean(error.message?.includes("invalid_grant"));
}

function isGoogleInvalidCredentials(error: unknown): boolean {
  if (!error || typeof error !== "object")
    return false;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /invalid credentials/i.test(message);
}

export async function persistGoogleOAuthTokens(
  integrationId: string,
  tokens: { refresh_token: string; access_token?: string | null; expiry_date?: number | null },
  expectedCredentials: { attemptId: string; clientId: string; clientSecret: string },
) {
  return withLockedIntegrationSettings(integrationId, async (tx, existing, currentSettings) => {
    if (
      currentSettings.clientId !== expectedCredentials.clientId
      || currentSettings.clientSecret !== expectedCredentials.clientSecret
    ) {
      consola.warn(
        `Google Calendar integration ${formatIntegrationLabel(existing)} ignored stale OAuth tokens; client credentials were changed`,
      );
      return "credentials_changed" as const;
    }

    if (currentSettings.oauthAttemptId !== expectedCredentials.attemptId) {
      consola.warn(
        `Google Calendar integration ${formatIntegrationLabel(existing)} ignored superseded OAuth tokens; a newer attempt is current`,
      );
      return "attempt_superseded" as const;
    }

    const {
      oauthAttemptId: _oauthAttemptId,
      ...settingsWithoutAttempt
    } = currentSettings;

    return tx.integration.update({
      where: { id: integrationId },
      data: {
        apiKey: tokens.refresh_token,
        settings: {
          ...settingsWithoutAttempt,
          accessToken: tokens.access_token,
          tokenExpiry: tokens.expiry_date,
          needsReauth: undefined,
        },
      },
    });
  });
}

export function getUsedGoogleAuthCredentials(
  integration: Integration,
  service?: Partial<Pick<GoogleCalendarServerService, "getAccessCredentialVersion">>,
) {
  const settings = (integration.settings as Record<string, unknown>) || {};
  const accessCredentials = service?.getAccessCredentialVersion?.() ?? {
    accessToken: (settings.accessToken as string | null | undefined) ?? null,
    tokenExpiry: (settings.tokenExpiry as number | null | undefined) ?? null,
  };
  return {
    refreshToken: integration.apiKey,
    ...accessCredentials,
  };
}

export async function throwIfGoogleReauthRequired(
  integrationId: string,
  error: unknown,
  usedCredentials: {
    accessToken?: string | null;
    refreshToken: string | null;
    tokenExpiry?: number | null;
  },
): Promise<void> {
  if (isGoogleRefreshTokenRevoked(error)) {
    const clearedToken = await withLockedIntegrationSettings(integrationId, async (tx, integration, currentSettings) => {
      if (integration.apiKey !== usedCredentials.refreshToken) {
        consola.warn(
          `Google Calendar integration ${formatIntegrationLabel(integration)} ignored stale invalid_grant; credentials were rotated`,
        );
        return false;
      }

      await tx.integration.update({
        where: { id: integrationId },
        data: {
          apiKey: null,
          settings: {
            ...currentSettings,
            needsReauth: true,
          },
        },
      });
      consola.warn(`Google Calendar integration ${formatIntegrationLabel(integration)} refresh token was revoked; re-authorization required`);
      return true;
    });

    if (clearedToken) {
      throw createError({
        statusCode: 401,
        message: GOOGLE_REAUTH_MESSAGE,
      });
    }

    throw error;
  }

  if (!isGoogleInvalidCredentials(error))
    return;

  const marked = await withLockedIntegrationSettings(integrationId, async (tx, integration, currentSettings) => {
    if (integration.apiKey !== usedCredentials.refreshToken) {
      consola.warn(
        `Google Calendar integration ${formatIntegrationLabel(integration)} ignored stale Invalid Credentials; credentials were rotated`,
      );
      return false;
    }

    if (!isCurrentGoogleAccessCredentialVersion(currentSettings, usedCredentials)) {
      consola.warn(
        `Google Calendar integration ${formatIntegrationLabel(integration)} ignored stale Invalid Credentials; access credentials were refreshed`,
      );
      return false;
    }

    await tx.integration.update({
      where: { id: integrationId },
      data: {
        settings: {
          ...currentSettings,
          needsReauth: true,
        },
      },
    });
    consola.warn(`Google Calendar integration ${formatIntegrationLabel(integration)} returned Invalid Credentials after refresh; re-authorization required`);
    return true;
  });

  if (marked) {
    throw createError({
      statusCode: 401,
      message: GOOGLE_REAUTH_MESSAGE,
    });
  }

  throw error;
}

export function createGoogleCalendarService(integration: Integration): GoogleCalendarServerService {
  if (!integration.apiKey) {
    throw createError({
      statusCode: 400,
      message: "Google Calendar integration is not authenticated. Please complete OAuth flow.",
    });
  }

  const settings = integration.settings as Record<string, unknown> || {};
  const clientId = settings.clientId as string;

  if (!clientId) {
    throw createError({
      statusCode: 400,
      message: "Client ID not found in integration settings",
    });
  }

  const usedRefreshToken = integration.apiKey;
  const usedAccessCredentials = {
    accessToken: (settings.accessToken as string | null | undefined) ?? null,
    tokenExpiry: (settings.tokenExpiry as number | null | undefined) ?? null,
  };

  const onTokenRefresh = async (id: string, newAccessToken: string, newExpiry: number) => {
    try {
      await withLockedIntegrationSettings(id, async (tx, existing, currentSettings) => {
        if (existing.apiKey !== usedRefreshToken)
          return;

        const nextAccessCredentials = {
          accessToken: newAccessToken,
          tokenExpiry: newExpiry,
        };

        if (!isCurrentGoogleAccessCredentialVersion(currentSettings, usedAccessCredentials)) {
          if (!advancesGoogleAccessCredentialVersion(currentSettings, nextAccessCredentials)) {
            consola.warn(
              `Google Calendar integration ${formatIntegrationLabel(existing)} ignored stale access-token refresh; a newer version is stored`,
            );
            return;
          }
        }

        await tx.integration.update({
          where: { id },
          data: {
            settings: {
              ...currentSettings,
              accessToken: newAccessToken,
              tokenExpiry: newExpiry,
            },
          },
        });

        usedAccessCredentials.accessToken = newAccessToken;
        usedAccessCredentials.tokenExpiry = newExpiry;
      });
    }
    catch (error) {
      consola.error(`Failed to save refreshed token for integration ${formatIntegrationLabel(integration)}:`, toLoggableError(error));
    }
  };

  return new GoogleCalendarServerService(
    clientId,
    settings.clientSecret as string || "",
    usedRefreshToken,
    settings.accessToken as string,
    settings.tokenExpiry as number,
    integration.id,
    onTokenRefresh,
  );
}
