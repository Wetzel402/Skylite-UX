import { CalendarDate } from "@internationalized/date";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { describe, expect, it } from "vitest";

import { fromAppCalendarDate } from "../../../../../app/lib/appTimezone";
import GlobalDateHeader from "../../../../../app/components/global/globalDateHeader.vue";

const currentDate = fromAppCalendarDate(new CalendarDate(2026, 12, 4));

async function headingFor(view: "month" | "week" | "day" | "agenda") {
  const wrapper = await mountSuspended(GlobalDateHeader, {
    props: { showNavigation: true, currentDate, view },
  });
  return wrapper.get("h2").text();
}

describe("GlobalDateHeader", () => {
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
});
