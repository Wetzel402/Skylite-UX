import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDemoSeed } from "../../../../app/lib/demo";
import {
  getBrowserTimezone,
  isTimezoneRegistered,
  setBrowserTimezone,
  setTimezoneRegistered,
} from "~/types/global";

describe("createDemoSeed timezone", () => {
  const now = new Date("2026-12-11T01:00:00.000Z");
  let prevRegistered: boolean;
  let prevTimezone: string | undefined;
  let dateTimeFormatSpy: { mockRestore: () => void } | undefined;

  beforeEach(() => {
    prevRegistered = isTimezoneRegistered();
    prevTimezone = getBrowserTimezone();
  });

  afterEach(() => {
    dateTimeFormatSpy?.mockRestore();
    dateTimeFormatSpy = undefined;
    setTimezoneRegistered(prevRegistered);
    setBrowserTimezone(prevTimezone ?? "");
  });

  function eventStarts(seed: { calendarEvents: { start: unknown }[] }) {
    return seed.calendarEvents
      .map(event => String(event.start))
      .sort();
  }

  function stubVisitorTimezone(timeZone: string) {
    const RealDateTimeFormat = Intl.DateTimeFormat;
    dateTimeFormatSpy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation((locales, options) => {
      if (options?.timeZone)
        return new RealDateTimeFormat(locales, options);
      return new RealDateTimeFormat(locales, { ...options, timeZone });
    });
  }

  it("shifts fixtures by visitor calendar day, not Chicago, before registration", () => {
    setTimezoneRegistered(true);
    setBrowserTimezone("Asia/Tokyo");
    const tokyoRegistered = createDemoSeed(now);

    setBrowserTimezone("America/Chicago");
    const chicagoRegistered = createDemoSeed(now);

    expect(eventStarts(tokyoRegistered)).not.toEqual(eventStarts(chicagoRegistered));

    setTimezoneRegistered(false);
    setBrowserTimezone("");
    stubVisitorTimezone("Asia/Tokyo");
    const tokyoVisitor = createDemoSeed(now);

    expect(eventStarts(tokyoVisitor)).toEqual(eventStarts(tokyoRegistered));
    expect(eventStarts(tokyoVisitor)).not.toEqual(eventStarts(chicagoRegistered));
  });
});
