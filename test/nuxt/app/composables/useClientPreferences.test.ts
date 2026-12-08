import type { Ref } from "vue";

import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import { useAppLayout, useClientPreferences, useViewPreferences } from "~/composables/useClientPreferences";
import { CALENDAR_MEALS_OPTIONS } from "~/types/ui";

const mediaQueries = vi.hoisted(() => new Map<string, Ref<boolean>>());
const cookieRefs = vi.hoisted(() => new Map<string, { value: unknown }>());

mockNuxtImport("useCookie", () => (key: string) => {
  if (!cookieRefs.has(key))
    cookieRefs.set(key, ref(undefined));
  return cookieRefs.get(key);
});
mockNuxtImport("onMounted", () => (callback: () => void) => callback());

vi.mock("@vueuse/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vueuse/core")>();
  const { ref } = await import("vue");
  return {
    ...actual,
    useMounted: () => ref(true),
    useMediaQuery: (query: string) => {
      if (!mediaQueries.has(query))
        mediaQueries.set(query, ref(false));
      return mediaQueries.get(query);
    },
  };
});

const QUERIES = {
  portrait: "(orientation: portrait)",
  phone: "(max-width: 639px)",
  short: "(max-height: 767px)",
  phoneHeight: "(max-height: 499px)",
  coarse: "(pointer: coarse)",
  wide: "(min-width: 900px)",
};

type ScreenFlags = Partial<Record<keyof typeof QUERIES, boolean>>;

function setScreen(flags: ScreenFlags) {
  for (const [key, query] of Object.entries(QUERIES)) {
    const media = mediaQueries.get(query);
    if (media)
      media.value = flags[key as keyof typeof QUERIES] ?? false;
  }
}

const WIDTH = "w-[min(425px,calc(100vw-1rem))]";
const WIDE_WIDTH = "w-[min(56rem,calc(100vw-2rem))]";
const STORAGE_KEY = "skylite-client-preferences";

async function loadPreferences() {
  vi.resetModules();
  const mod = await import("~/composables/useClientPreferences");
  return mod.useClientPreferences().preferences.value;
}

describe("useClientPreferences storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("reads showWeekNumbers from storage", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ showWeekNumbers: true }));
    expect((await loadPreferences())?.showWeekNumbers).toBe(true);
  });

  it("defaults showWeekNumbers to false when the key is missing", async () => {
    expect((await loadPreferences())?.showWeekNumbers).toBe(false);
  });
});

describe("useAppLayout", () => {
  beforeEach(() => {
    useAppLayout();
    setScreen({});
  });

  describe("navigation", () => {
    afterEach(() => {
      useClientPreferences().updatePreferences({ navigationLayout: "auto" });
    });

    it("uses the dock for auto in portrait", () => {
      setScreen({ portrait: true, phone: true });
      useClientPreferences().updatePreferences({ navigationLayout: "auto" });
      expect(useAppLayout().navigation.value).toBe("dock");
    });

    it("keeps an explicit sidebar in portrait", () => {
      setScreen({ portrait: true, phone: true });
      useClientPreferences().updatePreferences({ navigationLayout: "sidebar" });
      expect(useAppLayout().navigation.value).toBe("sidebar");
    });
  });

  describe("dialogPanelClass", () => {
    it("fills the screen on a phone in portrait", () => {
      setScreen({ coarse: true, phone: true, portrait: true });
      const panel = useAppLayout().dialogPanelClass(WIDTH);
      expect(panel).toContain("w-full h-dvh");
      expect(panel).not.toContain("max-h-[90dvh]");
    });

    it("fills the screen on a phone in landscape", () => {
      setScreen({ coarse: true, short: true, phoneHeight: true });
      expect(useAppLayout().dialogPanelClass(WIDTH)).toContain("w-full h-dvh");
    });

    it("keeps a centred dialog on a small tablet in landscape", () => {
      setScreen({ coarse: true, short: true });
      const { dialogPanelClass, dialogBarClass, isShortScreen } = useAppLayout();
      expect(isShortScreen.value).toBe(true);
      expect(dialogPanelClass(WIDTH)).toContain("max-h-[90dvh]");
      expect(dialogPanelClass(WIDTH)).not.toContain("w-full h-dvh");
      expect(dialogBarClass.value).toBe("px-4 py-2");
    });

    it("uses the given width in a narrow desktop window", () => {
      setScreen({ phone: true });
      const panel = useAppLayout().dialogPanelClass(WIDTH);
      expect(panel).toContain(WIDTH);
      expect(panel).toContain("max-h-[90dvh]");
    });

    it("stretches to 56rem on wide landscape screens", () => {
      setScreen({ wide: true });
      const panel = useAppLayout().dialogPanelClass(WIDTH);
      expect(panel).toContain(WIDE_WIDTH);
      expect(panel).not.toContain(WIDTH);
    });

    it("keeps the given width on wide portrait screens", () => {
      setScreen({ wide: true, portrait: true });
      const { dialogPanelClass, isWideLandscape } = useAppLayout();
      expect(isWideLandscape.value).toBe(false);
      expect(dialogPanelClass(WIDTH)).toContain(WIDTH);
    });
  });

  describe("dialogBarClass", () => {
    it("uses compact padding on short screens", () => {
      setScreen({ short: true });
      expect(useAppLayout().dialogBarClass.value).toBe("px-4 py-2");
    });

    it("uses default padding otherwise", () => {
      expect(useAppLayout().dialogBarClass.value).toBe("p-4");
    });
  });

  describe("pageHeaderClass", () => {
    it("uses compact padding on short screens", () => {
      setScreen({ short: true });
      expect(useAppLayout().pageHeaderClass.value).toBe("px-2 py-2 sm:px-4");
    });

    it("uses default padding otherwise", () => {
      expect(useAppLayout().pageHeaderClass.value).toBe("px-2 py-3 sm:px-4 sm:py-5");
    });
  });
});

describe("useClientPreferences", () => {
  it("defaults calendar meals to off", () => {
    expect(useClientPreferences().preferences.value?.calendarMeals).toBe("off");
    expect(CALENDAR_MEALS_OPTIONS.map(option => option.value)).toEqual(["off", "event", "icon"]);
  });
});

describe("useViewPreferences", () => {
  const CALENDAR_COOKIE = "skylite-calendar-view";
  const MEAL_PLANNER_COOKIE = "skylite-meal-planner-view";

  beforeEach(() => {
    cookieRefs.clear();
    localStorage.clear();
  });

  it("defaults to week on the calendar and day on the meal planner", () => {
    const { calendarView, mealPlannerView } = useViewPreferences();
    expect(calendarView.value).toBe("week");
    expect(mealPlannerView.value).toBe("day");
  });

  it("uses valid cookie values", () => {
    cookieRefs.set(CALENDAR_COOKIE, { value: "month" });
    cookieRefs.set(MEAL_PLANNER_COOKIE, { value: "agenda" });
    const { calendarView, mealPlannerView } = useViewPreferences();
    expect(calendarView.value).toBe("month");
    expect(mealPlannerView.value).toBe("agenda");
  });

  it("falls back to the defaults for invalid cookie values", () => {
    cookieRefs.set(CALENDAR_COOKIE, { value: "year" });
    cookieRefs.set(MEAL_PLANNER_COOKIE, { value: 42 });
    const { calendarView, mealPlannerView } = useViewPreferences();
    expect(calendarView.value).toBe("week");
    expect(mealPlannerView.value).toBe("day");
  });

  it("writes the cookies through the setters", () => {
    const { calendarView, mealPlannerView, setCalendarView, setMealPlannerView } = useViewPreferences();
    setCalendarView("agenda");
    setMealPlannerView("month");
    expect(cookieRefs.get(CALENDAR_COOKIE)?.value).toBe("agenda");
    expect(cookieRefs.get(MEAL_PLANNER_COOKIE)?.value).toBe("month");
    expect(calendarView.value).toBe("agenda");
    expect(mealPlannerView.value).toBe("month");
  });

  it("migrates saved views from localStorage when the cookies are unset", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ calendarView: "month", mealPlannerView: "week" }));
    const { calendarView, mealPlannerView } = useViewPreferences();
    expect(calendarView.value).toBe("month");
    expect(mealPlannerView.value).toBe("week");
  });

  it("ignores invalid or malformed saved views", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ calendarView: "year", mealPlannerView: null }));
    expect(useViewPreferences().calendarView.value).toBe("week");

    cookieRefs.clear();
    localStorage.setItem(STORAGE_KEY, "{not json");
    const { calendarView, mealPlannerView } = useViewPreferences();
    expect(calendarView.value).toBe("week");
    expect(mealPlannerView.value).toBe("day");
  });

  it("keeps an existing cookie and migrates only the missing one", () => {
    cookieRefs.set(CALENDAR_COOKIE, { value: "day" });
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ calendarView: "month", mealPlannerView: "agenda" }));
    const { calendarView, mealPlannerView } = useViewPreferences();
    expect(calendarView.value).toBe("day");
    expect(mealPlannerView.value).toBe("agenda");
  });
});
