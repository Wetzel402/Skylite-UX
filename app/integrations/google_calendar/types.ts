export type GoogleOAuthState = {
  integrationId: string;
  redirectUri: string;
  nonce: string;
};

export const GOOGLE_OAUTH_CALLBACK_PATH = "/api/integrations/google_calendar/callback";

const GOOGLE_OAUTH_STATE_COOKIE = "google_oauth_state";

export function getGoogleOAuthStateCookieName(nonce: string) {
  return `${GOOGLE_OAUTH_STATE_COOKIE}_${nonce}`;
}
