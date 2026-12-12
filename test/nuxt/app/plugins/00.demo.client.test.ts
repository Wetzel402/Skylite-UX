import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const { mockAdd } = vi.hoisted(() => ({
  mockAdd: vi.fn(),
}));

mockNuxtImport("useToast", () => () => ({ add: mockAdd }));

import demoPlugin from "../../../../app/plugins/00.demo.client";
import { handleDemoApiRequest, isDemoApiUrl } from "../../../../app/lib/demoApi";

describe("00.demo.client plugin", () => {
  const originalFetch = globalThis.fetch;
  let previousDemo: boolean | undefined;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (previousDemo !== undefined) {
      useRuntimeConfig().public.demo = previousDemo;
      previousDemo = undefined;
    }
    mockAdd.mockClear();
  });

  it("matches api paths used by fetch interceptor", () => {
    expect(isDemoApiUrl("/api/users")).toBe(true);
    expect(isDemoApiUrl("http://localhost:3000/api/todos")).toBe(true);
    expect(isDemoApiUrl("/favicon.ico")).toBe(false);
  });

  it("serves mocked users through the demo api handler", () => {
    const result = handleDemoApiRequest({ method: "GET", url: "/api/users" });
    expect(result.status).toBe(200);
    expect(Array.isArray(result.body)).toBe(true);
  });

  it("installs the fetch interceptor and serves /api/users", async () => {
    const config = useRuntimeConfig();
    previousDemo = Boolean(config.public.demo);
    config.public.demo = true;

    const nuxtApp = useNuxtApp();
    await nuxtApp.runWithContext(() => demoPlugin(nuxtApp));

    const response = await fetch("/api/users");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Array.isArray(body)).toBe(true);
  });
});
