import type { H3Event } from "h3";

import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { createIntegration } from "~~/test/nuxt/mocks/integration";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { describe, expect, it, vi, beforeEach } from "vitest";

import prisma from "~/lib/__mocks__/prisma";

const { defineEventHandler } = useH3TestUtils();

vi.mock("h3", async () => {
  const actual = await vi.importActual<typeof import("h3")>("h3");
  const getQueryMock = vi.fn((event: H3Event) => {
    const query = event?.context?.query;
    if (query && typeof query === "object") {
      return query;
    }
    return {};
  });
  return {
    ...actual,
    getQuery: getQueryMock,
  };
});

import handler from "~~/server/api/integrations/mealie/[...path]";

vi.mock("~/lib/prisma");

global.fetch = vi.fn();

describe("mealie proxy endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });


  const createBaseIntegration = () => createIntegration({
    name: "Mealie Integration",
    types: ["shopping"],
    service: "mealie" as const,
    apiKey: "test-api-key",
    baseUrl: "https://mealie.example.com",
  });

  const jsonResponse = (data: unknown) => new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

  describe("proxies requests successfully", () => {
    it("proxies GET request", async () => {
      const mockIntegration = createBaseIntegration();

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      
      vi.mocked(global.fetch).mockResolvedValue(jsonResponse({ data: "test" }));

      const event = createMockH3Event({
        params: { path: ["shopping-lists"] },
        query: { integrationId: "integration-1" },
        method: "GET",
      });

      const response = await handler(event);

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining("mealie.example.com"),
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({
            Authorization: `Bearer ${mockIntegration.apiKey}`,
          }),
        }),
      );

      expect(response).toEqual({ data: "test" });
    });

    it("proxies POST request with body", async () => {
      const mockIntegration = createBaseIntegration();

      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      vi.mocked(global.fetch).mockResolvedValue(jsonResponse({ success: true }));

      const event = createMockH3Event({
        params: { path: ["shopping-lists"] },
        query: { integrationId: "integration-1" },
        method: "POST",
        body: { name: "New List" },
      });

      const response = await handler(event);

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ name: "New List" }),
        }),
      );

      expect(response).toEqual({ success: true });
    });

    it("allows meal integrations and filters by mealie service", async () => {
      const mockIntegration = { ...createBaseIntegration(), types: ["meal"] };
      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockResolvedValue(jsonResponse({ items: [] }));

      const event = createMockH3Event({
        params: { path: ["api", "households", "mealplans"] },
        query: { integrationId: "integration-1", start_date: "2026-01-01" },
        method: "GET",
      });

      const response = await handler(event);

      expect(prisma.integration.findFirst).toHaveBeenCalledWith({
        where: { id: "integration-1", service: "mealie", enabled: true },
      });
      expect(global.fetch).toHaveBeenCalledWith(
        "https://mealie.example.com/api/households/mealplans?start_date=2026-01-01",
        expect.any(Object),
      );
      expect(response).toEqual({ items: [] });
    });

    it("returns binary media with content type and cache headers", async () => {
      const mockIntegration = { ...createBaseIntegration(), types: ["meal"] };
      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      const bytes = new Uint8Array([1, 2, 3]);
      vi.mocked(global.fetch).mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/webp" }),
        arrayBuffer: async () => bytes.buffer,
      } as Response);

      const setHeader = vi.fn();
      const event = createMockH3Event({
        params: { path: ["api", "media", "recipes", "recipe-1", "images", "min-original.webp"] },
        query: { integrationId: "integration-1" },
        method: "GET",
        node: { res: { setHeader } },
      } as unknown as Parameters<typeof createMockH3Event>[0]);

      const response = await handler(event);

      expect(Buffer.isBuffer(response)).toBe(true);
      expect(Array.from(response as Buffer)).toEqual([1, 2, 3]);
      expect(setHeader).toHaveBeenCalledWith("content-type", "image/webp");
      expect(setHeader).toHaveBeenCalledWith("x-content-type-options", "nosniff");
      expect(setHeader).toHaveBeenCalledWith("cache-control", "private, max-age=86400");
    });

    it("rejects scripted SVG media responses", async () => {
      const mockIntegration = { ...createBaseIntegration(), types: ["meal"] };
      prisma.integration.findFirst.mockResolvedValue(mockIntegration as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";
      const cancel = vi.fn(async () => undefined);
      const arrayBuffer = vi.fn(async () => new TextEncoder().encode(svg).buffer);
      vi.mocked(global.fetch).mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/svg+xml" }),
        body: { cancel },
        arrayBuffer,
      } as unknown as Response);

      const event = createMockH3Event({
        params: { path: ["api", "media", "recipes", "recipe-1", "images", "evil.svg"] },
        query: { integrationId: "integration-1" },
        method: "GET",
        node: { res: { setHeader: vi.fn() } },
      } as unknown as Parameters<typeof createMockH3Event>[0]);

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 415 });
      expect(cancel).toHaveBeenCalledOnce();
      expect(arrayBuffer).not.toHaveBeenCalled();
    });
  });

  describe("error handling", () => {
    it("throws 400 when path is missing", async () => {
      const event = createMockH3Event({
        params: {},
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 400 when integrationId is missing", async () => {
      const event = createMockH3Event({
        params: { path: ["shopping-lists"] },
        query: {},
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        message: "integrationId query parameter is required",
      });
    });

    it("throws 400 when integrationId is not a string", async () => {
      const event = createMockH3Event({
        params: { path: ["shopping-lists"] },
        query: { integrationId: ["a", "b"] },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        message: "integrationId query parameter is required",
      });
    });

    it("throws 404 when integration not found", async () => {
      prisma.integration.findFirst.mockResolvedValue(null);

      const event = createMockH3Event({
        params: { path: ["shopping-lists"] },
        query: { integrationId: "nonexistent" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 404 when the integration has no credentials", async () => {
      prisma.integration.findFirst.mockResolvedValue({
        ...createBaseIntegration(),
        apiKey: null,
        baseUrl: null,
      } as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createMockH3Event({
        params: { path: ["api", "recipes"] },
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it("keeps the upstream status and message for Mealie API errors", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockResolvedValue({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      } as Response);

      const event = createMockH3Event({
        params: { path: ["api", "recipes"] },
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 401, message: "Mealie API error: Unauthorized" });
    });

    it("hides unexpected error details behind a generic message", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockRejectedValue(new Error("getaddrinfo ENOTFOUND mealie.example.com"));

      const event = createMockH3Event({
        params: { path: ["api", "recipes"] },
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 500, message: "Failed to proxy request to Mealie" });
    });

    it("returns a 502 without the body when Mealie replies with HTML", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockResolvedValue(new Response("<html>Sign in to proxy</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }));

      const event = createMockH3Event({
        params: { path: ["api", "recipes"] },
        query: { integrationId: "integration-1" },
      });

      const error = await handler(event).catch((err: unknown) => err);
      expect(error).toMatchObject({ statusCode: 502, message: "Mealie returned an unexpected response" });
      expect(JSON.stringify(error)).not.toContain("Sign in to proxy");
    });

    it("accepts mixed-case JSON content types", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/JSON; charset=utf-8" },
      }));

      const setHeader = vi.fn();
      const event = createMockH3Event({
        params: { path: ["api", "recipes"] },
        query: { integrationId: "integration-1" },
        node: { res: { setHeader } },
      });

      await expect(handler(event)).resolves.toEqual({ ok: true });
      expect(setHeader).toHaveBeenCalledWith("content-type", "application/json");
      expect(setHeader).toHaveBeenCalledWith("x-content-type-options", "nosniff");
      expect(setHeader).not.toHaveBeenCalledWith("content-type", "text/html");
    });

    it("rejects a root JSON string instead of serving it as HTML", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify("<script>alert(1)</script>"), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));

      const setHeader = vi.fn();
      const event = createMockH3Event({
        params: { path: ["api", "recipes"] },
        query: { integrationId: "integration-1" },
        node: { res: { setHeader } },
      });

      const error = await handler(event).catch((err: unknown) => err);
      expect(error).toMatchObject({ statusCode: 502, message: "Mealie returned an unexpected response" });
      expect(JSON.stringify(error)).not.toContain("<script>");
      expect(setHeader).not.toHaveBeenCalledWith("content-type", "text/html");
    });

    it("returns null for an empty reply", async () => {
      prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockResolvedValue(new Response(null, { status: 204 }));

      const event = createMockH3Event({
        params: { path: ["api", "households", "mealplans", "1"] },
        query: { integrationId: "integration-1" },
        method: "DELETE",
      });

      await expect(handler(event)).resolves.toBeNull();
    });

    it.each([
      [["api", "..", "admin"]],
      [["api", "%2e%2e", "admin"]],
      [["api", "%2E.", "admin"]],
    ])("rejects dot segments in %j before calling Mealie", async (path) => {
      const event = createMockH3Event({
        params: { path },
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 400, message: "Invalid path" });
      expect(prisma.integration.findFirst).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
