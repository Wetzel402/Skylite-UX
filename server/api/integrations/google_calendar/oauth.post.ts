import { createError, defineEventHandler, getRequestURL, readBody, setCookie } from "h3";

import type { GoogleOAuthState } from "~/integrations/google_calendar/types";

import {
  getGoogleOAuthStateCookieName,
  GOOGLE_OAUTH_CALLBACK_PATH,
} from "~/integrations/google_calendar/types";
import prisma from "~/lib/prisma";

import { beginGoogleOAuthAttempt } from "../../../integrations/google_calendar";

const GOOGLE_OAUTH_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const integrationId = body?.integrationId;

  if (!integrationId || typeof integrationId !== "string") {
    throw createError({
      statusCode: 400,
      message: "integrationId is required",
    });
  }

  const integration = await prisma.integration.findFirst({
    where: {
      id: integrationId,
      types: { has: "calendar" },
      service: "google",
    },
  });

  if (!integration) {
    throw createError({
      statusCode: 404,
      message: "Google Calendar integration not found",
    });
  }

  const requestUrl = getRequestURL(event);
  const redirectUri = `${requestUrl.origin}${GOOGLE_OAUTH_CALLBACK_PATH}`;
  const nonce = Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, "0"),
  ).join("");

  const state: GoogleOAuthState = {
    integrationId,
    redirectUri,
    nonce,
  };

  const started = await beginGoogleOAuthAttempt(nonce, { integrationId, redirectUri });
  if (!started) {
    throw createError({
      statusCode: 404,
      message: "Google Calendar integration not found",
    });
  }

  setCookie(event, getGoogleOAuthStateCookieName(nonce), nonce, {
    path: GOOGLE_OAUTH_CALLBACK_PATH,
    maxAge: 600,
    sameSite: "lax",
    httpOnly: true,
    secure: requestUrl.protocol === "https:",
  });

  const params = new URLSearchParams({
    client_id: started.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: JSON.stringify(state),
  });

  return { url: `${GOOGLE_OAUTH_AUTHORIZE_URL}?${params.toString()}` };
});
