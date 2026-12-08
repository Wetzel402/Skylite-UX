import type { VueWrapper } from "@vue/test-utils";

import { mountSuspended } from "@nuxt/test-utils/runtime";
import { addDays } from "date-fns";
import { describe, expect, it } from "vitest";

import GlobalAgendaView from "../../../../../app/components/global/globalAgendaView.vue";

const days = [new Date(2026, 2, 8), addDays(new Date(2026, 2, 8), 1)];

function getSections(wrapper: VueWrapper) {
  const [emptyState, dayList] = wrapper.findAll(".overflow-y-auto > div");
  return {
    emptyStateShown: emptyState?.element instanceof HTMLElement && emptyState.element.style.display !== "none",
    dayListShown: dayList?.element instanceof HTMLElement && dayList.element.style.display !== "none",
  };
}

describe("GlobalAgendaView", () => {
  it("shows the full-page empty state when there are no events", async () => {
    const wrapper = await mountSuspended(GlobalAgendaView, { props: { days, events: [] } });
    expect(getSections(wrapper)).toEqual({ emptyStateShown: true, dayListShown: false });
  });

  it("shows day headers and per-day empty lines when showEmptyDays is set", async () => {
    const wrapper = await mountSuspended(GlobalAgendaView, {
      props: { days, events: [], showEmptyDays: true },
      slots: { "day-header": () => "meal-icon" },
    });
    expect(getSections(wrapper)).toEqual({ emptyStateShown: false, dayListShown: true });
    expect(wrapper.findAll("[data-date]")).toHaveLength(2);
    expect(wrapper.text().match(/meal-icon/g)).toHaveLength(2);
    expect(wrapper.text()).toContain("No events");
  });
});
