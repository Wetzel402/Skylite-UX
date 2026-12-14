import { CalendarDate } from "@internationalized/date";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

import GlobalDateHeader from "../../../../../app/components/global/globalDateHeader.vue";
import { fromAppCalendarDate } from "../../../../../app/lib/appTimezone";
import {
  setBrowserTimezone,
  setTimezoneRegistered,
} from "../../../../../app/types/global";

const { runtimeConfig } = vi.hoisted(() => ({
  runtimeConfig: {
    public: {
      tz: "America/Chicago",
    },
  },
}));

mockNuxtImport("useRuntimeConfig", (original) => {
  return () => {
    const config = original();
    return {
      ...config,
      public: {
        ...config.public,
        tz: runtimeConfig.public.tz,
      },
    };
  };
});

let currentDate: Date;

async function headingFor(view: "month" | "week" | "day" | "agenda") {
  const wrapper = await mountSuspended(GlobalDateHeader, {
    props: { showNavigation: true, currentDate, view },
  });
  return wrapper.get("h2").text();
}

describe("GlobalDateHeader", () => {
  beforeEach(() => {
    runtimeConfig.public.tz = "America/Chicago";
    setTimezoneRegistered(false);
    setBrowserTimezone("");
    currentDate = fromAppCalendarDate(new CalendarDate(2026, 12, 4));
  });

  afterEach(() => {
    vi.useRealTimers();
    setTimezoneRegistered(false);
    setBrowserTimezone("");
    runtimeConfig.public.tz = "America/Chicago";
  });

  it("names a week by the month it starts in", async () => {
    const text = await headingFor("week");
    expect(text).toBe("November 2026");
    expect(text).not.toContain("-");
  });

  it("names the month view by the current month", async () => {
    expect(await headingFor("month")).toBe("December 2026");
  });

  it("names the day view with the full date", async () => {
    expect(await headingFor("day")).toBe("December 4, 2026");
  });

  it("keeps a month range when the agenda crosses a month boundary", async () => {
    expect(await headingFor("agenda")).toBe("Nov - Dec 2026");
  });

  it("refreshes the clock and weekday when stable date advances past midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-26T05:59:00.000Z"));

    const wrapper = await mountSuspended(GlobalDateHeader, {
      props: { showNavigation: true, currentDate, view: "day" },
    });
    const dateLine = wrapper.find(".text-muted");
    expect(dateLine.text()).toContain("Sunday");

    vi.setSystemTime(new Date("2026-01-26T06:00:00.000Z"));
    useState<Date>("global-stable-date").value = new Date();
    await nextTick();

    expect(dateLine.text()).toContain("Monday");
    expect(wrapper.find("h1").text()).toMatch(/^12:00\s+AM$/);
  });
});
