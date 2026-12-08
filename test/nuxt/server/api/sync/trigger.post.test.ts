import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { createIntegration } from "~~/test/nuxt/mocks/integration";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { beforeEach, describe, expect, it, vi } from "vitest";

import prisma from "~/lib/__mocks__/prisma";
import { setupIntegrationSync } from "~~/server/plugins/02.syncManager";

const { defineEventHandler } = useH3TestUtils();

import handler from "~~/server/api/sync/trigger.post";

vi.mock("~/lib/prisma");
vi.mock("~~/server/plugins/02.syncManager", () => ({
  setupIntegrationSync: vi.fn(),
}));

describe("pOST /api/sync/trigger", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const createBaseIntegration = () => createIntegration({ settings: {} });

  describe("triggers sync successfully", () => {
    it("sets up an immediate sync", async () => {
      const body = { integrationId: "integration-1" };
      const mockIntegration = createBaseIntegration();

      prisma.integration.findUnique.mockResolvedValue(mockIntegration);
      vi.mocked(setupIntegrationSync).mockResolvedValue("ready");

      const event = createMockH3Event({
        method: "POST",
        body,
      });

      const response = await handler(event);

      expect(prisma.integration.findUnique).toHaveBeenCalledWith({
        where: { id: body.integrationId },
      });

      expect(setupIntegrationSync).toHaveBeenCalledWith(
        mockIntegration,
        true,
      );

      expect(response).toEqual({
        success: true,
        message: "Integration sync triggered successfully",
        integrationId: body.integrationId,
      });
    });

    it("reports when another setup supersedes the manual trigger", async () => {
      const body = { integrationId: "integration-1" };
      const mockIntegration = createBaseIntegration();

      prisma.integration.findUnique.mockResolvedValue(mockIntegration);
      vi.mocked(setupIntegrationSync).mockResolvedValue("superseded");

      const event = createMockH3Event({
        method: "POST",
        body,
      });

      const response = await handler(event);

      expect(response).toEqual({
        success: false,
        superseded: true,
        message: "A newer sync setup replaced this request",
        integrationId: body.integrationId,
      });
    });

    it("does not report a sync when the integration needs reauthorization", async () => {
      const body = { integrationId: "integration-1" };
      const mockIntegration = createIntegration({
        settings: { needsReauth: true },
      });

      prisma.integration.findUnique.mockResolvedValue(mockIntegration);
      vi.mocked(setupIntegrationSync).mockResolvedValue("skipped_reauth");

      const event = createMockH3Event({
        method: "POST",
        body,
      });

      const response = await handler(event);

      expect(setupIntegrationSync).toHaveBeenCalledWith(mockIntegration, true);
      expect(response).toEqual({
        success: false,
        needsReauth: true,
        message: "Integration requires re-authorization before syncing",
        integrationId: body.integrationId,
      });
    });
  });

  describe("error handling", () => {
    it("throws 400 when integrationId is missing", async () => {
      const event = createMockH3Event({
        method: "POST",
        body: {},
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        message: "integrationId is required",
      });
      expect(prisma.integration.findUnique).not.toHaveBeenCalled();
    });

    it("throws 400 when integrationId is not a string", async () => {
      const event = createMockH3Event({
        method: "POST",
        body: { integrationId: 42 },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        message: "integrationId is required",
      });
      expect(prisma.integration.findUnique).not.toHaveBeenCalled();
    });

    it("throws 400 when integrationId is an empty string", async () => {
      const event = createMockH3Event({
        method: "POST",
        body: { integrationId: "" },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        message: "integrationId is required",
      });
      expect(prisma.integration.findUnique).not.toHaveBeenCalled();
    });

    it("throws 404 when integration not found", async () => {
      prisma.integration.findUnique.mockResolvedValue(null);

      const event = createMockH3Event({
        method: "POST",
        body: {
          integrationId: "nonexistent",
        },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 404,
        message: "Integration not found",
      });
    });

    it("throws 400 when integration is not enabled", async () => {
      const mockIntegration = {
        ...createBaseIntegration(),
        enabled: false,
      };

      prisma.integration.findUnique.mockResolvedValue(mockIntegration);

      const event = createMockH3Event({
        method: "POST",
        body: {
          integrationId: "integration-1",
        },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 400,
        message: "Integration is not enabled",
      });
    });

    it("handles database errors", async () => {
      prisma.integration.findUnique.mockRejectedValue(
        new Error("Database error"),
      );

      const event = createMockH3Event({
        method: "POST",
        body: {
          integrationId: "integration-1",
        },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 500,
        message: "Failed to trigger integration sync",
      });
    });

    it("returns an error when setupIntegrationSync fails", async () => {
      const mockIntegration = createBaseIntegration();
      prisma.integration.findUnique.mockResolvedValue(mockIntegration);
      vi.mocked(setupIntegrationSync).mockRejectedValue(new Error("init failed"));

      const event = createMockH3Event({
        method: "POST",
        body: { integrationId: "integration-1" },
      });

      await expect(handler(event)).rejects.toMatchObject({
        statusCode: 500,
        message: "Failed to trigger integration sync",
      });
    });
  });
});
