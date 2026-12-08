import { mountSuspended } from "@nuxt/test-utils/runtime";
import { addDays, format } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computed, nextTick } from "vue";

import CalendarMainView from "../../../../../app/components/calendar/calendarMainView.vue";

vi.mock("~/composables/useMealPlans", async importOriginal => ({
  ...await importOriginal<typeof import("~/composables/useMealPlans")>(),
  useMealPlans: () => ({
    hasMealIntegrations: computed(() => false),
    trackMealRange: () => computed(() => []),
  }),
}));

vi.mock("~/composables/useCalendarIntegrations", async importOriginal => ({
  ...await importOriginal<typeof import("~/composables/useCalendarIntegrations")>(),
  useCalendarIntegrations: () => ({
    calendarIntegrations: computed(() => []),
  }),
}));

describe("CalendarMainView create defaults", () => {
  beforeEach(() => {
    useState("calendar-current-date").value = new Date(2026, 10, 10);
  });

  it("defaults Add new event to the navigated currentDate", async () => {
    const wrapper = await mountSuspended(CalendarMainView, {
      props: { events: [], initialView: "week" },
      global: { stubs: { CalendarEventDialog: true } },
    });

    expect(format(useState<Date>("calendar-current-date").value, "yyyy-MM-dd")).toBe("2026-11-10");
    await wrapper.findComponent({ name: "GlobalFloatingActionButton" }).vm.$emit("click");
    await nextTick();

    const dialog = wrapper.findComponent({ name: "CalendarEventDialog" });
    expect(dialog.props("isOpen")).toBe(true);
    const event = dialog.props("event") as { start: Date; end: Date };
    expect(format(event.start, "yyyy-MM-dd")).toBe("2026-11-10");
    expect(format(event.end, "yyyy-MM-dd")).toBe(format(addDays(event.start, 1), "yyyy-MM-dd"));
  });
});
