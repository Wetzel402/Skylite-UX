import { describe, it, expect } from "vitest";

import { getSlogan, isTimezoneRegistered, setTimezoneRegistered } from "~/types/global";

describe("global", () => {
  it("returns the slogan", () => {
    expect(getSlogan()).toBe("Life, Organized.");
  });

  it("tracks timezone registration", () => {
    setTimezoneRegistered(false);
    expect(isTimezoneRegistered()).toBe(false);
    setTimezoneRegistered(true);
    expect(isTimezoneRegistered()).toBe(true);
  });
});
