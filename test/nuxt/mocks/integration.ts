import type { Integration } from "~/types/database";

export function createIntegration<T extends Partial<Integration> = Record<never, never>>(
  overrides: T = {} as T,
): Omit<Integration, keyof T> & T {
  const base: Integration = {
    id: "integration-1",
    name: "Test Integration",
    types: ["calendar"],
    service: "iCal",
    enabled: true,
    apiKey: null,
    baseUrl: null,
    icon: null,
    settings: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  return { ...base, ...overrides };
}
