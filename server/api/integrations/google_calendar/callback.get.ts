import type { H3Event } from "h3";

import { consola } from "consola";
import { google } from "googleapis";
import { defineEventHandler, deleteCookie, getCookie, getQuery, sendRedirect } from "h3";

import type { GoogleOAuthState } from "~/integrations/google_calendar/types";
import type { OAuthErrorCode } from "~/types/integrations";

import { getGoogleOAuthStateCookieName, GOOGLE_OAUTH_CALLBACK_PATH } from "~/integrations/google_calendar/types";
import prisma from "~/lib/prisma";
import { formatIntegrationLabel, isOAuthErrorCode } from "~/types/integrations";

import { persistGoogleOAuthTokens, takeGoogleOAuthAttempt } from "../../../integrations/google_calendar";
import { toLoggableError } from "../../../utils/errors";

function redirectWithError(event: H3Event, code: OAuthErrorCode, detail?: unknown) {
  consola.error(`Google Calendar OAuth callback: ${code}`, ...(detail === undefined ? [] : [toLoggableError(detail)]));
  return sendRedirect(event, `/settings?error=${code}`);
}

function parseState(state: string): Partial<GoogleOAuthState> | null {
  try {
    const parsed: unknown = JSON.parse(state);
    return parsed && typeof parsed === "object" ? parsed as Partial<GoogleOAuthState> : null;
  }
  catch {
    return null;
  }
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const code = query.code;
  const state = query.state;
  const error = query.error;
  const stateData = typeof state === "string" && state ? parseState(state) : null;
  const stateCookieName = typeof stateData?.nonce === "string" && stateData.nonce
    ? getGoogleOAuthStateCookieName(stateData.nonce)
    : null;
  const expectedNonce = stateCookieName ? getCookie(event, stateCookieName) : undefined;
  const stateMatches = Boolean(stateData?.nonce && expectedNonce && stateData.nonce === expectedNonce);
  const oauthAttempt = stateMatches && stateData?.nonce
    ? takeGoogleOAuthAttempt(stateData.nonce)
    : null;

  if (stateMatches && stateCookieName)
    deleteCookie(event, stateCookieName, { path: GOOGLE_OAUTH_CALLBACK_PATH });

  if (error)
    return redirectWithError(event, isOAuthErrorCode(error) ? error : "authorization_failed", error);

  if (typeof code !== "string" || !code || typeof state !== "string" || !state)
    return redirectWithError(event, "invalid_request");

  if (!stateData)
    return redirectWithError(event, "invalid_request");

  if (!stateMatches || !oauthAttempt)
    return redirectWithError(event, "state_mismatch");

  if (
    stateData.integrationId !== oauthAttempt.integrationId
    || stateData.redirectUri !== oauthAttempt.redirectUri
  ) {
    return redirectWithError(event, "state_mismatch");
  }

  const { integrationId, redirectUri } = oauthAttempt;
  const attemptId = stateData.nonce;
  if (typeof attemptId !== "string" || !attemptId)
    return redirectWithError(event, "state_mismatch");

  try {
    const existingIntegration = await prisma.integration.findFirst({
      where: {
        id: integrationId,
        types: { has: "calendar" },
        service: "google",
      },
    });

    if (!existingIntegration)
      return redirectWithError(event, "integration_not_found");

    const existingSettings = existingIntegration.settings as Record<string, unknown> || {};
    const clientId = existingSettings.clientId as string;
    const clientSecret = existingSettings.clientSecret as string;

    if (!clientId || !clientSecret)
      return redirectWithError(event, "missing_credentials");

    const oauth2Client = new google.auth.OAuth2(
      clientId,
      clientSecret,
      redirectUri,
    );

    const tokenResult = await oauth2Client.getToken(code).catch((tokenError: unknown) =>
      tokenError instanceof Error ? tokenError : new Error(String(tokenError)),
    );
    if (tokenResult instanceof Error)
      return redirectWithError(event, "token_exchange_failed", tokenResult);

    const { tokens } = tokenResult;
    if (!tokens.refresh_token)
      return redirectWithError(event, "no_refresh_token");

    const integration = await persistGoogleOAuthTokens(
      integrationId,
      {
        refresh_token: tokens.refresh_token,
        access_token: tokens.access_token,
        expiry_date: tokens.expiry_date,
      },
      { attemptId, clientId, clientSecret },
    );
    if (integration === "credentials_changed")
      return redirectWithError(event, "credentials_changed");
    if (integration === "attempt_superseded")
      return redirectWithError(event, "attempt_superseded");
    if (!integration)
      return redirectWithError(event, "integration_not_found");

    consola.success(`Google Calendar integration ${formatIntegrationLabel(integration)} authenticated successfully`);

    return sendRedirect(event, `/settings?openSetup=${integration.id}`);
  }
  catch (unexpectedError) {
    return redirectWithError(event, "authorization_failed", unexpectedError);
  }
});
