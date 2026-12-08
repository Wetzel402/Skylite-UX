import type { calendar_v3 } from "googleapis";

import consola from "consola";
import { google } from "googleapis";

import type { GoogleCalendarEvent, GoogleCalendarListItem } from "./types";

import { toLoggableError } from "../../utils/errors";
import { getCalendarSyncWindow } from "../../utils/rrule";

const GOOGLE_CALENDAR_QUOTA_REASONS = new Set([
  "calendarUsageLimitsExceeded",
  "dailyLimitExceeded",
  "quotaExceeded",
  "rateLimitExceeded",
  "userRateLimitExceeded",
]);

export function isGoogleCalendarNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object")
    return false;
  const err = error as { code?: number | string; status?: number; response?: { status?: number }; message?: string };
  if (err.code === 404 || err.code === "404" || err.status === 404 || err.response?.status === 404)
    return true;
  return typeof err.message === "string" && /not found/i.test(err.message);
}

function isGoogleCalendarQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object")
    return false;
  const err = error as {
    code?: number | string;
    errors?: { reason?: string }[];
    message?: string;
    response?: {
      data?: { error?: { errors?: { reason?: string }[]; message?: string } };
      status?: number;
    };
    status?: number;
  };
  const reasons = [
    ...(Array.isArray(err.errors) ? err.errors : []),
    ...(Array.isArray(err.response?.data?.error?.errors) ? err.response.data.error.errors : []),
  ]
    .map(entry => entry.reason)
    .filter((reason): reason is string => typeof reason === "string");
  if (reasons.some(reason => GOOGLE_CALENDAR_QUOTA_REASONS.has(reason)))
    return true;
  const message = err.message || err.response?.data?.error?.message;
  return typeof message === "string" && /quota|rate.?limit/i.test(message);
}

function isGoogleCalendarScopedFetchError(error: unknown): boolean {
  return isGoogleCalendarNotFoundError(error) || isGoogleCalendarQuotaError(error);
}

export class GoogleCalendarServerService {
  private oauth2Client;
  private calendar: calendar_v3.Calendar;
  private refreshPromise: Promise<void> | null = null;
  private persistPromise: Promise<void> | null = null;

  constructor(
    clientId: string,
    clientSecret: string,
    refreshToken: string,
    accessToken?: string,
    expiry?: number,
    integrationId?: string,
    onTokenRefresh?: (integrationId: string, accessToken: string, expiry: number) => Promise<void>,
  ) {
    this.oauth2Client = new google.auth.OAuth2({
      clientId,
      clientSecret,
      forceRefreshOnFailure: true,
    });

    this.oauth2Client.on("tokens", (tokens) => {
      const accessToken = tokens.access_token;
      const expiryDate = tokens.expiry_date;
      if (!integrationId || !onTokenRefresh || !accessToken || !expiryDate)
        return;
      const save = (async () => {
        try {
          await onTokenRefresh(integrationId, accessToken, expiryDate);
        }
        catch (callbackError) {
          consola.error("GoogleCalendarServerService: Failed to persist refreshed token via callback:", toLoggableError(callbackError));
        }
      })();
      this.persistPromise = save.finally(() => {
        if (this.persistPromise === save)
          this.persistPromise = null;
      });
    });

    this.oauth2Client.setCredentials({
      refresh_token: refreshToken,
      access_token: accessToken,
      expiry_date: expiry,
    });

    this.calendar = google.calendar({ version: "v3", auth: this.oauth2Client });
  }

  getAccessCredentialVersion() {
    return {
      accessToken: this.oauth2Client.credentials.access_token ?? null,
      tokenExpiry: this.oauth2Client.credentials.expiry_date ?? null,
    };
  }

  private async awaitPendingTokenPersist(): Promise<void> {
    if (this.persistPromise)
      await this.persistPromise;
  }

  private async ensureValidToken(): Promise<void> {
    const credentials = this.oauth2Client.credentials;
    const now = Date.now();
    const expiryDate = credentials.expiry_date;

    const needsRefresh = !expiryDate || expiryDate < now + 30000;

    if (!needsRefresh) {
      await this.awaitPendingTokenPersist();
      return;
    }

    if (this.refreshPromise) {
      await this.refreshPromise;
      await this.awaitPendingTokenPersist();
      return;
    }

    this.refreshPromise = (async () => {
      try {
        await this.oauth2Client.refreshAccessToken();
      }
      catch (error) {
        consola.error("GoogleCalendarServerService: Failed to refresh access token:", toLoggableError(error));
        throw error;
      }
      finally {
        this.refreshPromise = null;
      }
    })();

    await this.refreshPromise;
    await this.awaitPendingTokenPersist();
  }

  async listCalendars(): Promise<GoogleCalendarListItem[]> {
    await this.ensureValidToken();

    try {
      const response = await this.calendar.calendarList.list();
      const calendars = response.data.items || [];

      return calendars.map((cal) => {
        const googleRole = cal.accessRole || "";
        const accessRole = (googleRole === "writer" || googleRole === "owner") ? "write" : "read";

        return {
          id: cal.id || "",
          summary: cal.summary || "",
          description: cal.description || undefined,
          backgroundColor: cal.backgroundColor || "#000000",
          foregroundColor: cal.foregroundColor || "#FFFFFF",
          primary: cal.primary || undefined,
          accessRole,
        };
      });
    }
    catch (error) {
      consola.error("GoogleCalendarServerService: Failed to list calendars:", toLoggableError(error));
      throw error;
    }
    finally {
      await this.awaitPendingTokenPersist();
    }
  }

  async fetchEventsFromCalendar(calendarId: string): Promise<GoogleCalendarEvent[]> {
    try {
      const { start: startDate, end: endDate } = getCalendarSyncWindow();

      const response = await this.calendar.events.list({
        calendarId,
        timeMin: startDate.toISOString(),
        timeMax: endDate.toISOString(),
        maxResults: 2500,
        singleEvents: false,
      });

      const events = response.data.items || [];

      return events.map(event => ({
        id: event.id || "",
        summary: event.summary || "",
        description: event.description || undefined,
        start: {
          dateTime: event.start?.dateTime || undefined,
          date: event.start?.date || undefined,
        },
        end: {
          dateTime: event.end?.dateTime || undefined,
          date: event.end?.date || undefined,
        },
        location: event.location || undefined,
        recurrence: event.recurrence || undefined,
        status: event.status || "",
        calendarId,
      }));
    }
    catch (error) {
      consola.error(`GoogleCalendarServerService: Failed to fetch events from calendar ${calendarId}:`, toLoggableError(error));
      throw error;
    }
    finally {
      await this.awaitPendingTokenPersist();
    }
  }

  async fetchEvents(calendarIds: string[]): Promise<GoogleCalendarEvent[]> {
    await this.ensureValidToken();

    try {
      const allEvents: GoogleCalendarEvent[] = [];

      for (const calendarId of calendarIds) {
        try {
          const events = await this.fetchEventsFromCalendar(calendarId);
          allEvents.push(...events);
        }
        catch (error: unknown) {
          if (isGoogleCalendarScopedFetchError(error)) {
            consola.warn(`GoogleCalendarServerService: Calendar ${calendarId} did not sync:`, toLoggableError(error));
            continue;
          }
          consola.error(`GoogleCalendarServerService: Failed to fetch events for calendar ${calendarId}:`, toLoggableError(error));
          throw error;
        }
      }

      return allEvents;
    }
    finally {
      await this.awaitPendingTokenPersist();
    }
  }

  async fetchEvent(calendarId: string, eventId: string): Promise<GoogleCalendarEvent> {
    await this.ensureValidToken();

    try {
      const response = await this.calendar.events.get({
        calendarId,
        eventId,
      });

      const event = response.data;

      return {
        id: event.id || "",
        summary: event.summary || "",
        description: event.description || undefined,
        start: {
          dateTime: event.start?.dateTime || undefined,
          date: event.start?.date || undefined,
        },
        end: {
          dateTime: event.end?.dateTime || undefined,
          date: event.end?.date || undefined,
        },
        location: event.location || undefined,
        recurrence: event.recurrence || undefined,
        status: event.status || "",
        calendarId,
      };
    }
    catch (error) {
      consola.error(`GoogleCalendarServerService: Failed to fetch event ${eventId} from calendar ${calendarId}:`, toLoggableError(error));
      throw error;
    }
    finally {
      await this.awaitPendingTokenPersist();
    }
  }

  async updateEvent(calendarId: string, eventId: string, eventData: {
    summary: string;
    description?: string;
    start: { dateTime?: string; date?: string; timeZone?: string };
    end: { dateTime?: string; date?: string; timeZone?: string };
    location?: string;
    recurrence?: string[];
  }): Promise<GoogleCalendarEvent> {
    await this.ensureValidToken();

    try {
      const response = await this.calendar.events.update({
        calendarId,
        eventId,
        requestBody: {
          summary: eventData.summary,
          description: eventData.description,
          location: eventData.location,
          start: eventData.start,
          end: eventData.end,
          recurrence: eventData.recurrence,
        },
      });

      return {
        id: response.data.id || "",
        summary: response.data.summary || "",
        description: response.data.description || undefined,
        start: {
          dateTime: response.data.start?.dateTime || undefined,
          date: response.data.start?.date || undefined,
        },
        end: {
          dateTime: response.data.end?.dateTime || undefined,
          date: response.data.end?.date || undefined,
        },
        location: response.data.location || undefined,
        recurrence: response.data.recurrence || undefined,
        status: response.data.status || "",
        calendarId,
      };
    }
    catch (error) {
      consola.error(`GoogleCalendarServerService: Failed to update event ${eventId}:`, toLoggableError(error));
      throw error;
    }
    finally {
      await this.awaitPendingTokenPersist();
    }
  }

  async deleteEvent(calendarId: string, eventId: string): Promise<void> {
    await this.ensureValidToken();

    try {
      await this.calendar.events.delete({
        calendarId,
        eventId,
        sendUpdates: "all",
      });
    }
    catch (error) {
      consola.error(`GoogleCalendarServerService: Failed to delete event ${eventId}:`, toLoggableError(error));
      throw error;
    }
    finally {
      await this.awaitPendingTokenPersist();
    }
  }

  async addEvent(calendarId: string, eventData: {
    summary: string;
    description?: string;
    start: { dateTime?: string; date?: string; timeZone?: string };
    end: { dateTime?: string; date?: string; timeZone?: string };
    location?: string;
    recurrence?: string[];
  }): Promise<GoogleCalendarEvent> {
    await this.ensureValidToken();

    try {
      const response = await this.calendar.events.insert({
        calendarId,
        requestBody: {
          summary: eventData.summary,
          description: eventData.description,
          location: eventData.location,
          start: eventData.start,
          end: eventData.end,
          recurrence: eventData.recurrence,
        },
      });

      return {
        id: response.data.id || "",
        summary: response.data.summary || "",
        description: response.data.description || undefined,
        start: {
          dateTime: response.data.start?.dateTime || undefined,
          date: response.data.start?.date || undefined,
        },
        end: {
          dateTime: response.data.end?.dateTime || undefined,
          date: response.data.end?.date || undefined,
        },
        location: response.data.location || undefined,
        recurrence: response.data.recurrence || undefined,
        status: response.data.status || "",
        calendarId,
      };
    }
    catch (error) {
      consola.error(`GoogleCalendarServerService: Failed to add event:`, toLoggableError(error));
      throw error;
    }
    finally {
      await this.awaitPendingTokenPersist();
    }
  }
}
