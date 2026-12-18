import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

import type { CalendarEvent } from "~/types/calendar";

import CalendarEventDialog from "../../../../../app/components/calendar/calendarEventDialog.vue";
import CalendarEventItem from "../../../../../app/components/calendar/calendarEventItem.vue";
import {
  getBrowserTimezone,
  isTimezoneRegistered,
  setBrowserTimezone,
  setTimezoneRegistered,
} from "~/types/global";

const lateNight = new Date("2026-12-17T05:00:00.000Z");
const RealDateTimeFormat = Intl.DateTimeFormat;

function makeEvent(overrides: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: "evt-1",
    title: "LateNight 11pm",
    start: lateNight,
    end: new Date("2026-12-17T05:30:00.000Z"),
    allDay: false,
    users: [],
    ...overrides,
  } as CalendarEvent;
}

function normalize(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

function activeViewText(wrapper: Awaited<ReturnType<typeof mountSuspended>>, view: string) {
  const section = wrapper.get(`[data-calendar-view="${view}"]`);
  expect(section.isVisible()).toBe(true);
  return normalize(section.text());
}

describe("calendarEventItem labels use the app time zone", () => {
  let prevRegistered: boolean;
  let prevTimezone: string | undefined;
  let dateTimeFormatSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    prevRegistered = isTimezoneRegistered();
    prevTimezone = getBrowserTimezone();
    setTimezoneRegistered(true);
    setBrowserTimezone("America/Chicago");
    dateTimeFormatSpy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
      function (locales, options) {
        return new RealDateTimeFormat(locales ?? "en-US", options);
      },
    );
  });

  afterEach(() => {
    dateTimeFormatSpy.mockRestore();
    setTimezoneRegistered(prevRegistered);
    setBrowserTimezone(prevTimezone ?? "");
  });

  for (const view of ["week", "day", "agenda"]) {
    it(`renders 11:00 PM - 11:30 PM in ${view} view`, async () => {
      const wrapper = await mountSuspended(CalendarEventItem, {
        props: { event: makeEvent({}), view },
      });
      const text = activeViewText(wrapper, view).toUpperCase();
      expect(text).toMatch(/11:00\s+PM/);
      expect(text).toMatch(/11:30\s+PM/);
      expect(text).not.toMatch(/2:00\s+PM/);
      expect(text).not.toMatch(/9:00\s+PM/);
    });
  }

  it("treats midnight-to-midnight app-zone timed events as all day", async () => {
    const wrapper = await mountSuspended(CalendarEventItem, {
      props: {
        event: makeEvent({
          title: "Midnight span",
          start: new Date("2026-12-17T06:00:00.000Z"),
          end: new Date("2026-12-18T06:00:00.000Z"),
        }),
        view: "week",
      },
    });
    expect(activeViewText(wrapper, "week")).toContain("All day");
  });

  it("keeps all-day events labelled All day", async () => {
    for (const view of ["week", "day", "agenda"]) {
      const wrapper = await mountSuspended(CalendarEventItem, {
        props: {
          event: makeEvent({
            title: "AllDay Dec17",
            start: new Date("2026-12-17T00:00:00.000Z"),
            end: new Date("2026-12-18T00:00:00.000Z"),
            allDay: true,
          }),
          view,
        },
      });
      expect(activeViewText(wrapper, view)).toContain("All day");
    }
  });
});

describe("CalendarEventDialog", () => {
  const mounted: Awaited<ReturnType<typeof mountSuspended>>[] = [];

  async function mountDialog(props: {
    event: CalendarEvent | null;
    isOpen: boolean;
  }) {
    const wrapper = await mountSuspended(CalendarEventDialog, { props, attachTo: document.body });
    mounted.push(wrapper);
    await nextTick();
    await nextTick();
    return wrapper;
  }

  afterEach(() => {
    mounted.splice(0).forEach(wrapper => wrapper.unmount());
  });

  it("closes on Escape", async () => {
    const wrapper = await mountDialog({ isOpen: true, event: null });
    await wrapper.find(".fixed.inset-0").trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toBeTruthy();
  });

  it("moves focus into the dialog when it opens", async () => {
    const wrapper = await mountDialog({ isOpen: true, event: null });
    const panel = wrapper.find("[tabindex=\"-1\"]").element as HTMLElement;
    expect(panel.contains(document.activeElement)).toBe(true);
  });
});
