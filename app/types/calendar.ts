export type ICalAttendee = {
  cn: string;
  mailto: string;
  role: string;
};

export type ICalEvent = {
  type: "VEVENT";
  uid: string;
  summary: string;
  description?: string;
  location?: string;
  dtstart: string;
  dtend: string;
  attendees?: ICalAttendee[];
  rrule?: {
    freq: string;
    interval?: number;
    byday?: string[];
    bymonth?: number[];
    bymonthday?: number[];
    count?: number;
    until?: string;
    seriesDtstart?: string;
  };
};

export type CalendarView = "month" | "week" | "day" | "agenda";

const CALENDAR_VIEWS: readonly CalendarView[] = ["month", "week", "day", "agenda"];

export type SourceCalendar = {
  integrationId: string;
  integrationName?: string;
  calendarId: string;
  calendarName?: string;
  accessRole: "read" | "write";
  canEdit: boolean;
  eventColor?: string;
  userColor?: string | string[];
  eventId?: string;
};

export type CalendarEvent = {
  id: string;
  title: string;
  description?: string;
  mergeDescription?: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  color?: string | string[];
  location?: string;
  ical_event?: ICalEvent;
  integrationId?: string;
  calendarId?: string;
  sourceCalendars?: SourceCalendar[];
  users?: Array<{
    id: string;
    name: string;
    avatar?: string | null;
    color?: string | null;
  }>;
};

export type CalendarEventSlotProps<TClickEvent> = {
  event: CalendarEvent;
  view: CalendarView;
  compact: boolean;
  currentDay?: Date;
  onClick: (clickEvent: TClickEvent) => void;
};

export type CalendarEventSlots<TClickEvent> = {
  "event"?: (props: CalendarEventSlotProps<TClickEvent>) => unknown;
  "day-header"?: (props: { day: Date }) => unknown;
};

export type PlaceholderEvent = CalendarEvent & {
  isPlaceholder: true;
  position: number;
};

export type IntegrationTarget = {
  integrationId: string;
  calendarId?: string | null;
};

export function isCalendarView(value: unknown): value is CalendarView {
  return typeof value === "string" && CALENDAR_VIEWS.includes(value as CalendarView);
}

export function getBaseCalendarEventId(id: string) {
  const match = id.match(/^(.+)-(\d{8}(?:T\d{6}Z?)?)$/);
  return match?.[1] || id;
}
