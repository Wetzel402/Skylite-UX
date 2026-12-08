import type { H3Event } from "h3";

import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { createIntegration } from "~~/test/nuxt/mocks/integration";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { describe, expect, it, vi, beforeEach } from "vitest";

import prisma from "~/lib/__mocks__/prisma";

const { defineEventHandler } = useH3TestUtils();

vi.mock("h3", async () => {
  const actual = await vi.importActual("h3");
  return {
    ...actual,
    getQuery: vi.fn((event: H3Event) => {
      if (event?.context?.query) {
        return event.context.query;
      }
      return {};
    }),
  };
});

import handler from "~~/server/api/integrations/tandoor/[...path]";

vi.mock("~/lib/prisma");

global.fetch = vi.fn();

describe("tandoor proxy endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });


  const createBaseIntegration = () => createIntegration({
    name: "Tandoor Integration",
    types: ["shopping"],
    service: "tandoor" as const,
    apiKey: "test-api-key",
    baseUrl: "https://tandoor.example.com",
  });

  const mockIntegrationFound = () => prisma.integration.findFirst.mockResolvedValue(createBaseIntegration() as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

  describe("proxies requests successfully", () => {
    it("proxies GET request", async () => {
      mockIntegrationFound();

      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify({ data: "test" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));

      const event = createMockH3Event({
        params: { path: ["recipes"] },
        query: { integrationId: "integration-1" },
        method: "GET",
      });

      const response = await handler(event);

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining("tandoor.example.com/api/recipes"),
        expect.objectContaining({
          method: "GET",
        }),
      );

      expect(response).toEqual({ data: "test" });
    });

    it("puts the trailing slash on the path before the query string", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));

      const event = createMockH3Event({
        params: { path: ["recipe"] },
        query: { integrationId: "integration-1", query: "soup", page_size: "20", tags: ["a", "b"] },
      });

      await handler(event);

      expect(global.fetch).toHaveBeenCalledWith(
        "https://tandoor.example.com/api/recipe/?query=soup&page_size=20&tags=a&tags=b",
        expect.any(Object),
      );
    });

    it("looks up the integration by service so meal-only integrations work", async () => {
      prisma.integration.findFirst.mockResolvedValue({ ...createBaseIntegration(), types: ["meal"] } as Awaited<ReturnType<typeof prisma.integration.findFirst>>);
      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));

      const event = createMockH3Event({
        params: { path: ["meal-plan"] },
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).resolves.toEqual({ results: [] });
      expect(prisma.integration.findFirst).toHaveBeenCalledWith({
        where: { id: "integration-1", service: "tandoor", enabled: true },
      });
      expect(global.fetch).toHaveBeenCalledWith("https://tandoor.example.com/api/meal-plan/", expect.any(Object));
    });

    it("returns binary media from the media path with content type and cache headers", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }));

      const setHeader = vi.fn();
      const event = createMockH3Event({
        params: { path: ["media", "recipes", "photo.jpg"] },
        query: { integrationId: "integration-1", width: "128" },
        method: "GET",
        node: { res: { setHeader } },
      } as unknown as Parameters<typeof createMockH3Event>[0]);

      const response = await handler(event);

      expect(global.fetch).toHaveBeenCalledWith("https://tandoor.example.com/media/recipes/photo.jpg?width=128", expect.any(Object));
      expect(Buffer.isBuffer(response)).toBe(true);
      expect(Array.from(response as Buffer)).toEqual([1, 2, 3]);
      expect(setHeader).toHaveBeenCalledWith("content-type", "image/jpeg");
      expect(setHeader).toHaveBeenCalledWith("x-content-type-options", "nosniff");
      expect(setHeader).toHaveBeenCalledWith("cache-control", "private, max-age=86400");
    });

    it("rejects scripted SVG media responses", async () => {
      mockIntegrationFound();
      const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";
      vi.mocked(global.fetch).mockResolvedValue(new Response(svg, {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      }));

      const event = createMockH3Event({
        params: { path: ["media", "recipes", "evil.svg"] },
        query: { integrationId: "integration-1" },
        method: "GET",
        node: { res: { setHeader: vi.fn() } },
      } as unknown as Parameters<typeof createMockH3Event>[0]);

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 415 });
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

    it("throws 404 when integration not found", async () => {
      prisma.integration.findFirst.mockResolvedValue(null as Awaited<ReturnType<typeof prisma.integration.findFirst>>);

      const event = createMockH3Event({
        params: { path: ["recipes"] },
        query: { integrationId: "nonexistent" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("keeps the status but not the upstream body for Tandoor API errors", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response("<html>Django debug SECRET_KEY</html>", {
        status: 404,
        statusText: "Not Found",
        headers: { "content-type": "text/html" },
      }));

      const event = createMockH3Event({
        params: { path: ["shopping-list-entry", "999"] },
        query: { integrationId: "integration-1" },
      });

      const error = await handler(event).catch((err: unknown) => err);
      expect(error).toMatchObject({ statusCode: 404, message: "Tandoor API error: Not Found" });
      expect(JSON.stringify(error)).not.toContain("SECRET_KEY");
    });

    it("returns a 502 without the body when Tandoor replies with HTML", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response("<html>Tandoor login</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }));

      const event = createMockH3Event({
        params: { path: ["does-not-exist"] },
        query: { integrationId: "integration-1" },
      });

      const error = await handler(event).catch((err: unknown) => err);
      expect(error).toMatchObject({ statusCode: 502, message: "Tandoor returned an unexpected response" });
      expect(JSON.stringify(error)).not.toContain("Tandoor login");
    });

    it("rejects a root JSON string instead of serving it as HTML", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify("<script>alert(1)</script>"), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));

      const setHeader = vi.fn();
      const event = createMockH3Event({
        params: { path: ["recipes"] },
        query: { integrationId: "integration-1" },
        node: { res: { setHeader } },
      });

      const error = await handler(event).catch((err: unknown) => err);
      expect(error).toMatchObject({ statusCode: 502, message: "Tandoor returned an unexpected response" });
      expect(JSON.stringify(error)).not.toContain("<script>");
      expect(setHeader).not.toHaveBeenCalledWith("content-type", "text/html");
    });

    it("sets JSON Content-Type for object responses", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));

      const setHeader = vi.fn();
      const event = createMockH3Event({
        params: { path: ["recipe"] },
        query: { integrationId: "integration-1" },
        node: { res: { setHeader } },
      });

      await expect(handler(event)).resolves.toEqual({ results: [] });
      expect(setHeader).toHaveBeenCalledWith("content-type", "application/json");
      expect(setHeader).toHaveBeenCalledWith("x-content-type-options", "nosniff");
      expect(setHeader).not.toHaveBeenCalledWith("content-type", "text/html");
    });

    it("accepts JSON media types with a +json suffix", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { "content-type": "application/vnd.api+json; charset=utf-8" },
      }));

      const setHeader = vi.fn();
      const event = createMockH3Event({
        params: { path: ["recipe"] },
        query: { integrationId: "integration-1" },
        node: { res: { setHeader } },
      });

      await expect(handler(event)).resolves.toEqual({ results: [] });
      expect(setHeader).toHaveBeenCalledWith("content-type", "application/json");
    });

    it("rejects Content-Types that only contain json as a substring", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response("{}", {
        status: 200,
        headers: { "content-type": "text/notjson" },
      }));

      const event = createMockH3Event({
        params: { path: ["recipes"] },
        query: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 502,
        message: "Tandoor returned an unexpected response",
      });
    });

    it("returns null for an empty reply", async () => {
      mockIntegrationFound();
      vi.mocked(global.fetch).mockResolvedValue(new Response(null, { status: 204 }));

      const event = createMockH3Event({
        params: { path: ["shopping-list-entry", "1"] },
        query: { integrationId: "integration-1" },
        method: "DELETE",
      });

      await expect(handler(event)).resolves.toBeNull();
    });

    it.each([
      [[".."]],
      [["%2e%2e"]],
      [["shopping-list-entry", "..", "..", "admin"]],
    ])("rejects dot segments in %j before calling Tandoor", async (path) => {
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
