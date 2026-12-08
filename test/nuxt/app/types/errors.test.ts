import { describe, it, expect } from "vitest";

import { getErrorMessage, getFetchErrorMessage, isApiError } from "~/types/errors";

describe("errors", () => {
  describe("isApiError", () => {
    it("returns true for object with code", () => {
      expect(isApiError({ code: 1 })).toBe(true);
    });

    it("returns true for object with message", () => {
      expect(isApiError({ message: "x" })).toBe(true);
    });

    it("returns true for object with response", () => {
      expect(isApiError({ response: {} })).toBe(true);
    });

    it("returns false for null", () => {
      expect(isApiError(null)).toBe(false);
    });

    it("returns false for string", () => {
      expect(isApiError("string")).toBe(false);
    });

    it("returns false for object without code, message, or response", () => {
      expect(isApiError({})).toBe(false);
    });
  });

  describe("getFetchErrorMessage", () => {
    it("returns the server message from error data", () => {
      const error = Object.assign(new Error("[GET] \"/api/x?baseUrl=https://secret.example/feed.ics\": 400"), {
        data: { message: "fetch failed" },
      });
      expect(getFetchErrorMessage(error, "fallback")).toBe("fetch failed");
    });

    it("does not fall back to the error message, which can contain the request URL", () => {
      const error = new Error("[GET] \"/api/x?baseUrl=https://secret.example/feed.ics\": <no response>");
      expect(getFetchErrorMessage(error, "fallback")).toBe("fallback");
    });

    it("returns the fallback for empty or non-string data messages", () => {
      expect(getFetchErrorMessage({ data: { message: "" } }, "fallback")).toBe("fallback");
      expect(getFetchErrorMessage({ data: { message: 1 } }, "fallback")).toBe("fallback");
      expect(getFetchErrorMessage({ data: null }, "fallback")).toBe("fallback");
      expect(getFetchErrorMessage(null, "fallback")).toBe("fallback");
    });
  });

  describe("getErrorMessage", () => {
    it("returns the server message for fetch errors", () => {
      const error = Object.assign(new Error("[POST] \"/api/integrations\": 400 Bad Request"), {
        data: { message: "Invalid base URL" },
      });
      expect(getErrorMessage(error, "fallback")).toBe("Invalid base URL");
    });

    it("uses the fallback instead of the request URL when fetch errors have no server message", () => {
      const error = Object.assign(new Error("[POST] \"/api/todo-columns\": <no response>"), { data: undefined });
      expect(getErrorMessage(error, "Failed to create todo column")).toBe("Failed to create todo column");
    });

    it("returns the fallback when fetch errors have empty data and empty message", () => {
      const error = Object.assign(new Error(""), { data: null });
      expect(getErrorMessage(error, "Failed to create todo column")).toBe("Failed to create todo column");
    });

    it("returns the message of errors thrown by app code", () => {
      expect(getErrorMessage(new Error("This integration does not support selecting calendars"), "fallback"))
        .toBe("This integration does not support selecting calendars");
    });

    it("returns the fallback for empty errors and non-errors", () => {
      expect(getErrorMessage(new Error(""), "fallback")).toBe("fallback");
      expect(getErrorMessage("boom", "fallback")).toBe("fallback");
      expect(getErrorMessage(null, "fallback")).toBe("fallback");
    });
  });
});
