import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";

import {
  setBrowserTimezone,
  setTimezoneRegistered,
} from "~/types/global";

const {
  mockUseState,
  stableDateRef,
  mockToAppCalendarDate,
  mockAddAppDays,
  mockFromAppCalendarDate,
  actualAppTimezone,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue");
  const r = ref(new Date("2026-01-26T12:00:00Z"));
  return {
    stableDateRef: r,
    mockUseState: vi.fn((_key: string, init?: () => Date) => {
      if (init) {
        r.value = init();
      }
      return r;
    }),
    mockToAppCalendarDate: vi.fn(),
    mockAddAppDays: vi.fn(),
    mockFromAppCalendarDate: vi.fn(),
    actualAppTimezone: {
      current: null as null | typeof import("~/lib/appTimezone"),
    },
  };
});

mockNuxtImport("useState", () => mockUseState);

vi.mock("~/lib/appTimezone", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/appTimezone")>();
  actualAppTimezone.current = actual;
  mockToAppCalendarDate.mockImplementation(actual.toAppCalendarDate);
  mockAddAppDays.mockImplementation(actual.addAppDays);
  mockFromAppCalendarDate.mockImplementation(actual.fromAppCalendarDate);
  return {
    ...actual,
    toAppCalendarDate: mockToAppCalendarDate,
    addAppDays: mockAddAppDays,
    fromAppCalendarDate: mockFromAppCalendarDate,
  };
});

const runtimeConfig = {
  public: {
    tz: "America/Chicago",
  },
};

vi.stubGlobal("useRuntimeConfig", () => runtimeConfig);

import {
  msUntilNextAppMidnight,
  msUntilNextStep,
  useStableDate,
} from "../../../../app/composables/useStableDate";

function restoreAppTimezoneMocks() {
  const actual = actualAppTimezone.current;
  if (!actual)
    return;
  mockToAppCalendarDate.mockImplementation(actual.toAppCalendarDate);
  mockAddAppDays.mockImplementation(actual.addAppDays);
  mockFromAppCalendarDate.mockImplementation(actual.fromAppCalendarDate);
}

describe("useStableDate", () => {
  beforeEach(() => {
    stableDateRef.value = new Date("2026-01-26T12:00:00Z");
    runtimeConfig.public.tz = "America/Chicago";
    setTimezoneRegistered(false);
    setBrowserTimezone("");
    restoreAppTimezoneMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    setTimezoneRegistered(false);
    setBrowserTimezone("");
    runtimeConfig.public.tz = "America/Chicago";
    restoreAppTimezoneMocks();
  });

  describe("msUntilNextStep", () => {
    it("returns a positive delay to the next five-minute UTC boundary", () => {
      expect(msUntilNextStep(new Date("2026-01-26T10:58:00.000Z"))).toBe(2 * 60 * 1000);
      expect(msUntilNextStep(new Date("2026-01-26T10:59:30.000Z"))).toBe(30 * 1000);
      expect(msUntilNextStep(new Date("2026-01-26T11:00:00.000Z"))).toBe(5 * 60 * 1000);
    });

    it("stays strictly positive during a repeated local hour after fall-back", () => {
      const secondOccurrence = new Date("2025-11-02T06:10:00.000Z");
      const delay = msUntilNextStep(secondOccurrence);
      expect(delay).toBeGreaterThan(0);
      expect(delay).toBe(5 * 60 * 1000 - (secondOccurrence.getTime() % (5 * 60 * 1000)));
      expect(delay).toBe(5 * 60 * 1000);
    });
  });

  describe("msUntilNextAppMidnight", () => {
    it("returns delay to next midnight in the app timezone", () => {
      expect(msUntilNextAppMidnight(new Date("2026-01-26T05:58:00.000Z"))).toBe(2 * 60 * 1000);
      expect(msUntilNextAppMidnight(new Date("2026-01-26T05:59:30.000Z"))).toBe(30 * 1000);
    });

    it("stays strictly positive", () => {
      expect(msUntilNextAppMidnight(new Date("2026-01-26T06:00:00.000Z"))).toBeGreaterThan(0);
    });
  });

  async function importFresh() {
    vi.resetModules();
    return (await import("../../../../app/composables/useStableDate")).useStableDate;
  }

  it("schedules timeout using app midnight when it is earlier than the step", async () => {
    const now = new Date("2026-01-26T10:58:00.000Z");
    const midnightDelayMs = 60_000;
    expect(msUntilNextStep(now)).toBe(2 * 60 * 1000);
    expect(midnightDelayMs).toBeLessThan(msUntilNextStep(now));

    vi.useFakeTimers();
    vi.setSystemTime(now);
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const useFreshStableDate = await importFresh();
    mockFromAppCalendarDate.mockReturnValue(new Date(now.getTime() + midnightDelayMs));
    useFreshStableDate();

    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), midnightDelayMs);
  });

  it("should return stable date from getStableDate", () => {
    const { getStableDate } = useStableDate();
    expect(getStableDate()).toEqual(stableDateRef.value);
  });

  it("should return fallback when parseStableDate receives undefined", () => {
    const fallback = new Date("2025-06-15");
    const { parseStableDate } = useStableDate();
    expect(parseStableDate(undefined, fallback)).toEqual(fallback);
  });

  it("should return stableDate when parseStableDate receives undefined and no fallback", () => {
    const { parseStableDate } = useStableDate();
    expect(parseStableDate(undefined)).toEqual(stableDateRef.value);
  });

  it("should return stableDate when parseStableDate receives null or invalid input", () => {
    const { parseStableDate } = useStableDate();
    expect(parseStableDate(null)).toEqual(stableDateRef.value);
    expect(parseStableDate("")).toEqual(stableDateRef.value);
    expect(parseStableDate("not-a-date")).toEqual(stableDateRef.value);
  });

  it("tryParseStableDate returns null for missing or invalid input", () => {
    const { tryParseStableDate } = useStableDate();
    expect(tryParseStableDate(null)).toBeNull();
    expect(tryParseStableDate(undefined)).toBeNull();
    expect(tryParseStableDate("")).toBeNull();
    expect(tryParseStableDate("not-a-date")).toBeNull();
    expect(tryParseStableDate(new Date("invalid"))).toBeNull();
  });

  it("tryParseStableDate returns a Date for valid input", () => {
    const { tryParseStableDate } = useStableDate();
    expect(tryParseStableDate("2025-07-20T14:30:00Z")).toEqual(
      new Date("2025-07-20T14:30:00Z"),
    );
  });

  it("should return Date unchanged when parseStableDate receives Date", () => {
    const d = new Date("2025-03-10");
    const { parseStableDate } = useStableDate();
    expect(parseStableDate(d)).toBe(d);
  });

  it("should parse ISO string with T and Z", () => {
    const { parseStableDate } = useStableDate();
    const result = parseStableDate("2025-07-20T14:30:00Z");
    expect(result).toEqual(new Date("2025-07-20T14:30:00Z"));
  });

  it("should parse date string without T and Z", () => {
    const { parseStableDate } = useStableDate();
    const result = parseStableDate("2025-07-20");
    expect(result).toEqual(new Date("2025-07-20"));
  });

  it("should update stableDate when the timer fires at the top of the hour", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-26T10:58:00Z"));
    const useFreshStableDate = await importFresh();
    const { getStableDate } = useFreshStableDate();
    const before = getStableDate().getTime();
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(getStableDate().getTime()).not.toBe(before);
    expect(getStableDate().getUTCHours()).toBe(11);
    expect(getStableDate().getUTCMinutes()).toBe(0);
  });

  it("should update stableDate at app midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-26T05:58:00Z"));
    const useFreshStableDate = await importFresh();
    const { getStableDate } = useFreshStableDate();
    const before = getStableDate().getTime();
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(getStableDate().getTime()).not.toBe(before);
    expect(getStableDate().getUTCHours()).toBe(6);
    expect(getStableDate().getUTCMinutes()).toBe(0);
  });

  it("starts a single timer no matter how many callers use it", async () => {
    vi.useFakeTimers();
    const useFreshStableDate = await importFresh();
    useFreshStableDate();
    useFreshStableDate();
    useFreshStableDate();
    expect(vi.getTimerCount()).toBe(1);
  });
});
