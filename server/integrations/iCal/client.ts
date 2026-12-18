import consola from "consola";
import ical from "ical.js";

import type { ICalEvent } from "./types";

import { getCalendarSyncWindow } from "../../utils/rrule";

type ICalDesign = {
  design?: {
    strict?: boolean;
  };
};

const icalWithDesign = ical as unknown as ICalDesign;

if (icalWithDesign.design) {
  icalWithDesign.design.strict = false;
}

export class ICalServerService {
  async fetchEventsFromUrl(url: string): Promise<ICalEvent[]> {
    const response = await fetch(url);
    const icalData = await response.text();
    const jcalData = ical.parse(icalData);
    const vcalendar = new ical.Component(jcalData);
    const vevents = vcalendar.getAllSubcomponents("vevent");

    const events: ICalEvent[] = [];

    const { start: startDate, end: endDate } = getCalendarSyncWindow();

    for (const vevent of vevents) {
      try {
        const rrule = vevent.getFirstPropertyValue("rrule");

        if (rrule) {
          events.push(...this.expandRecurringEvent(vevent, startDate, endDate));
        }
        else {
          const parsed = this.parseICalEventOrNull(vevent);
          if (parsed) {
            events.push(parsed);
          }
          else {
            consola.warn(
              "ICalServerService: Skipping VEVENT (parse failed):",
              this.getVeventUidForLog(vevent),
            );
          }
        }
      }
      catch (error) {
        consola.warn(
          "ICalServerService: Skipping VEVENT:",
          this.getVeventUidForLog(vevent),
          error,
        );
      }
    }

    return events;
  }

  private getVeventUidForLog(vevent: ical.Component): string {
    try {
      const prop = vevent.getFirstProperty("uid");
      if (!prop) {
        return "unknown";
      }
      const raw = prop.jCal[3];
      return typeof raw === "string" ? raw : "unknown";
    }
    catch {
      return "unknown";
    }
  }

  private parseICalEventOrNull(vevent: ical.Component): ICalEvent | null {
    try {
      return this.parseICalEvent(vevent);
    }
    catch {
      return null;
    }
  }

  private parseICalEvent(vevent: ical.Component): ICalEvent {
    const dtstart = vevent.getFirstPropertyValue("dtstart") as ical.Time;
    const dtend = vevent.getFirstPropertyValue("dtend") as ical.Time;

    const startUTC = dtstart
      ? dtstart.convertToZone(ical.TimezoneService.get("UTC")).toString()
      : new Date().toISOString().replace(".000", "");

    let endUTC: string;
    if (dtend) {
      endUTC = dtend.convertToZone(ical.TimezoneService.get("UTC")).toString();
    }
    else if (dtstart?.isDate) {
      const startDate = dtstart.convertToZone(ical.TimezoneService.get("UTC")).toJSDate();
      const endDate = new Date(Date.UTC(
        startDate.getUTCFullYear(),
        startDate.getUTCMonth(),
        startDate.getUTCDate() + 1,
      ));
      endUTC = ical.Time.fromJSDate(endDate, true).toString();
    }
    else {
      endUTC = startUTC;
    }

    return {
      type: "VEVENT",
      uid: vevent.getFirstPropertyValue("uid") as string || "",
      summary: vevent.getFirstPropertyValue("summary") as string || "",
      description: vevent.getFirstPropertyValue("description") as string || "",
      dtstart: startUTC,
      dtend: endUTC,
      location: vevent.getFirstPropertyValue("location") as string || undefined,
      attendees: vevent.getAllSubcomponents("attendee")?.map((attendee: ical.Component) => ({
        cn: attendee.getFirstPropertyValue("cn") as string || "",
        mailto: attendee.getFirstPropertyValue("email") as string || "",
        role: attendee.getFirstPropertyValue("role") as string || "REQ-PARTICIPANT",
      })) || undefined,
      rrule: vevent.getFirstPropertyValue("rrule")
        ? {
            freq: (vevent.getFirstPropertyValue("rrule") as ical.Recur).freq,
            ...(vevent.getFirstPropertyValue("rrule") as ical.Recur).interval && {
              interval: (vevent.getFirstPropertyValue("rrule") as ical.Recur).interval,
            },
            ...((vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("byday")?.length && {
              byday: (vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("byday") as string[],
            }),
            ...((vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("bymonth")?.length && {
              bymonth: (vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("bymonth") as number[],
            }),
            ...(typeof (vevent.getFirstPropertyValue("rrule") as ical.Recur).count === "number" && {
              count: (vevent.getFirstPropertyValue("rrule") as ical.Recur).count as number,
            }),
            ...(vevent.getFirstPropertyValue("rrule") as ical.Recur).until && {
              until: (vevent.getFirstPropertyValue("rrule") as ical.Recur).until?.toString(),
            },
          }
        : undefined,
    };
  }

  private expandRecurringEvent(vevent: ical.Component, startDate: Date, endDate: Date): ICalEvent[] {
    const events: ICalEvent[] = [];

    try {
      const dtstart = vevent.getFirstPropertyValue("dtstart") as ical.Time;

      if (!dtstart) {
        const parsed = this.parseICalEventOrNull(vevent);
        return parsed ? [parsed] : [];
      }

      const expansion = new ical.RecurExpansion({
        component: vevent,
        dtstart,
      });

      let count = 0;
      let iterations = 0;
      const maxInstances = 2000;
      const maxIterations = 50000;

      while (count < maxInstances && iterations++ < maxIterations) {
        const currentTime = expansion.next();

        if (!currentTime) {
          break;
        }

        const currentDate = currentTime.toJSDate();

        if (currentDate > endDate) {
          break;
        }

        if (currentDate >= startDate) {
          const eventInstance = this.createRecurringEventInstance(vevent, currentTime);
          if (eventInstance) {
            events.push(eventInstance);
          }
          count++;
        }
      }
    }
    catch (error) {
      consola.warn("ICalServerService: Failed to expand recurring event:", error);
      const parsed = this.parseICalEventOrNull(vevent);
      if (!parsed) {
        consola.warn(
          "ICalServerService: Skipping recurring VEVENT after expand failure:",
          this.getVeventUidForLog(vevent),
        );
      }
      return parsed ? [parsed] : [];
    }

    return events;
  }

  private createRecurringEventInstance(vevent: ical.Component, occurrenceTime: ical.Time): ICalEvent | null {
    try {
      const dtstart = vevent.getFirstPropertyValue("dtstart") as ical.Time;
      const dtend = vevent.getFirstPropertyValue("dtend") as ical.Time;

      const originalStart = dtstart.toJSDate();
      const originalEnd = dtend ? dtend.toJSDate() : originalStart;
      const duration = originalEnd.getTime() - originalStart.getTime();

      const newStart = occurrenceTime.toJSDate();
      const newEnd = new Date(newStart.getTime() + duration);

      const isAllDay = dtstart.isDate;

      let start: Date;
      let end: Date;

      if (isAllDay) {
        const dayMs = 24 * 60 * 60 * 1000;
        const originalStartDay = Date.UTC(dtstart.year, dtstart.month - 1, dtstart.day);
        const originalEndDay = dtend
          ? Date.UTC(dtend.year, dtend.month - 1, dtend.day)
          : originalStartDay;
        const spanDays = Math.max(0, Math.round((originalEndDay - originalStartDay) / dayMs));
        start = new Date(Date.UTC(occurrenceTime.year, occurrenceTime.month - 1, occurrenceTime.day));
        end = new Date(start.getTime() + spanDays * dayMs);
      }
      else {
        start = newStart;
        end = newEnd;
      }

      const startUTC = ical.Time.fromJSDate(start, true).toString();
      const endUTC = ical.Time.fromJSDate(end, true).toString();

      const eventInstance: ICalEvent = {
        type: "VEVENT",
        uid: `${vevent.getFirstPropertyValue("uid")}-${occurrenceTime.toICALString()}`,
        summary: vevent.getFirstPropertyValue("summary") as string || "",
        description: vevent.getFirstPropertyValue("description") as string || "",
        dtstart: startUTC,
        dtend: endUTC,
        location: vevent.getFirstPropertyValue("location") as string || undefined,
        attendees: vevent.getAllSubcomponents("attendee")?.map((attendee: ical.Component) => ({
          cn: attendee.getFirstPropertyValue("cn") as string || "",
          mailto: attendee.getFirstPropertyValue("email") as string || "",
          role: attendee.getFirstPropertyValue("role") as string || "REQ-PARTICIPANT",
        })) || undefined,
        rrule: vevent.getFirstPropertyValue("rrule")
          ? {
              freq: (vevent.getFirstPropertyValue("rrule") as ical.Recur).freq,
              ...(vevent.getFirstPropertyValue("rrule") as ical.Recur).interval && {
                interval: (vevent.getFirstPropertyValue("rrule") as ical.Recur).interval,
              },
              ...((vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("byday")?.length && {
                byday: (vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("byday") as string[],
              }),
              ...((vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("bymonth")?.length && {
                bymonth: (vevent.getFirstPropertyValue("rrule") as ical.Recur).getComponent("bymonth") as number[],
              }),
              ...(typeof (vevent.getFirstPropertyValue("rrule") as ical.Recur).count === "number" && {
                count: (vevent.getFirstPropertyValue("rrule") as ical.Recur).count as number,
              }),
              ...(vevent.getFirstPropertyValue("rrule") as ical.Recur).until && {
                until: (vevent.getFirstPropertyValue("rrule") as ical.Recur).until?.toString(),
              },
            }
          : undefined,
      };
      return eventInstance;
    }
    catch (error) {
      consola.warn("ICalServerService: Failed to create recurring event instance:", error);
      return null;
    }
  }
}
