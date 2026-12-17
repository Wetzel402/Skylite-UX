import { describe, it, expect } from "vitest";

import type { ShoppingListItem } from "~/types/database";

import { getIntegrationCapabilities, registerIntegration } from "~/types/integrations";

import {
  getIntegrationFields,
  getFieldsForItem,
  getServiceFactories,
  integrationConfigs,
} from "../../../../app/integrations/integrationConfig";

describe("integrationConfig", () => {
  describe("getIntegrationFields", () => {
    it("returns dialogFields for known service", () => {
      const fields = getIntegrationFields("iCal");
      expect(Array.isArray(fields)).toBe(true);
    });

    it("returns empty array for unknown service", () => {
      const fields = getIntegrationFields("unknown");
      expect(fields).toEqual([]);
    });

    it("returns the shared dialogFields for a multi-type service", () => {
      expect(getIntegrationFields("mealie").length).toBeGreaterThan(0);
    });
  });

  describe("getFieldsForItem", () => {
    const allFields = [{ key: "a" }, { key: "b" }];

    it("returns allFields when integrationType is undefined", () => {
      expect(getFieldsForItem(null, undefined, allFields)).toEqual(allFields);
    });

    it("returns allFields when integrationType has no filter", () => {
      expect(getFieldsForItem(null, "iCal", allFields)).toEqual(allFields);
    });

    it("shows food fields for a mealie item linked to a food when isFood is null (Mealie v3)", () => {
      const fields = [
        { key: "notes" },
        { key: "quantity" },
        { key: "unit" },
        { key: "food" },
      ];
      const item: ShoppingListItem = {
        id: "x",
        name: "milk",
        checked: false,
        order: 0,
        notes: null,
        quantity: 1,
        unit: "gallon",
        label: null,
        food: "milk",
        integrationData: { isFood: null, foodId: "food-1" },
      };
      const result = getFieldsForItem(item, "mealie", fields);
      expect(result.map(f => f.key)).toEqual(["notes", "quantity", "unit", "food"]);
    });

    it("returns filtered array for mealie when item is null", () => {
      const fields = [
        { key: "notes" },
        { key: "quantity" },
        { key: "unit" },
        { key: "food" },
      ];
      const result = getFieldsForItem(null, "mealie", fields);
      expect(Array.isArray(result)).toBe(true);
      expect(result.map(f => f.key)).toEqual(["notes", "quantity"]);
    });

    it("returns filtered array for mealie when item has isFood true", () => {
      const fields = [
        { key: "notes" },
        { key: "quantity" },
        { key: "unit" },
        { key: "food" },
      ];
      const item: ShoppingListItem = {
        id: "x",
        name: "",
        checked: false,
        order: 0,
        notes: null,
        quantity: 0,
        unit: null,
        label: null,
        food: null,
        integrationData: { isFood: true },
      };
      const result = getFieldsForItem(item, "mealie", fields);
      expect(Array.isArray(result)).toBe(true);
      expect(result.map(f => f.key)).toEqual([
        "notes",
        "quantity",
        "unit",
        "food",
      ]);
    });

    it("offers the unit field for tandoor when adding an item", () => {
      const fields = [{ key: "name" }, { key: "quantity" }, { key: "unit" }];
      const result = getFieldsForItem(null, "tandoor", fields);
      expect(result.map(f => f.key)).toEqual(["name", "quantity", "unit"]);
    });

    it("offers the unit field for a tandoor item that has no unit yet", () => {
      const fields = [{ key: "name" }, { key: "quantity" }, { key: "unit" }];
      const item: ShoppingListItem = {
        id: "x",
        name: "Bananas",
        checked: false,
        order: 0,
        notes: null,
        quantity: 6,
        unit: null,
        label: null,
        food: "Bananas",
      };
      const result = getFieldsForItem(item, "tandoor", fields);
      expect(result.map(f => f.key)).toEqual(["name", "quantity", "unit"]);
    });
  });

  describe("getServiceFactories", () => {
    it("returns factory entries for each integration config", () => {
      const factories = getServiceFactories();
      expect(Array.isArray(factories)).toBe(true);
      expect(factories.length).toBeGreaterThan(0);
      for (const f of factories) {
        expect(f).toHaveProperty("key");
        expect(f).toHaveProperty("factory");
        expect(typeof f.key).toBe("string");
        expect(typeof f.factory).toBe("function");
      }
    });

    it("keys factories by service with one entry per service", () => {
      const keys = getServiceFactories().map(f => f.key);
      expect(keys).toEqual(expect.arrayContaining(["iCal", "google", "shifts", "mealie", "tandoor"]));
      expect(new Set(keys).size).toBe(keys.length);
    });

    it("passes the integration types to the Tandoor service", async () => {
      registerIntegration(integrationConfigs.find(item => item.service === "tandoor")!);
      const factory = getServiceFactories().find(f => f.key === "tandoor")!.factory;
      const service = factory("int-1", "key", "http://tandoor", undefined, ["meal"]);
      const capabilities = await (service as { getCapabilities: () => Promise<string[]> }).getCapabilities();
      expect(capabilities).toContain("random_recipes");
      expect(capabilities).not.toContain("add_items");
    });
  });

  describe("meal capabilities", () => {
    const mealCapabilities = ["get_meals", "add_meals", "edit_meals", "delete_meals", "search_recipes", "random_recipes", "view_recipes", "add_to_shopping"];

    it.each(["mealie", "tandoor"])("declares every meal capability for %s", (service) => {
      const config = integrationConfigs.find(item => item.service === service);
      expect(getIntegrationCapabilities(config, ["meal"])).toEqual(mealCapabilities);
    });
  });
});
