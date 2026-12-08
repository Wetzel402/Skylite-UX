import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";

const { mockUseState, stableDateRef } = vi.hoisted(() => {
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
  };
});

mockNuxtImport("useState", () => mockUseState);

import { msUntilNextStep, useStableDate } from "../../../../app/composables/useStableDate";

describe("useStableDate", () => {
  beforeEach(() => {
    stableDateRef.value = new Date("2026-01-26T12:00:00Z");
  });

  afterEach(() => {
    vi.useRealTimers();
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

  async function importFresh() {
    vi.resetModules();
    return (await import("../../../../app/composables/useStableDate")).useStableDate;
  }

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

  it("starts a single timer no matter how many callers use it", async () => {
    vi.useFakeTimers();
    const useFreshStableDate = await importFresh();
    useFreshStableDate();
    useFreshStableDate();
    useFreshStableDate();
    expect(vi.getTimerCount()).toBe(1);
  });
});
