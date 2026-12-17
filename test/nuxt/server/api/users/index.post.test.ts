import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { describe, expect, it, vi } from "vitest";

import prisma from "~/lib/__mocks__/prisma";
import handler from "~~/server/api/users/index.post";
import { isValidUserColorInput, normalizeUserColor } from "~~/server/utils/normalizeUserColor";

const { defineEventHandler } = useH3TestUtils();

vi.mock("~/lib/prisma");

describe("pOST /api/users", () => {
  it("is registered as an event handler", () =>
    expect(defineEventHandler).toHaveBeenCalled());

  const createBaseRequestBody = () => ({
    name: "Test User",
  });

  describe("creates user successfully", () => {
    it.each([
      {
        name: "basic user",
        requestBody: (base: ReturnType<typeof createBaseRequestBody>) => base,
      },
      {
        name: "user with email",
        requestBody: (base: ReturnType<typeof createBaseRequestBody>) => ({
          ...base,
          email: "test@example.com",
        }),
      },
      {
        name: "user with avatar and color",
        requestBody: (base: ReturnType<typeof createBaseRequestBody>) => ({
          ...base,
          avatar: "avatar-url",
          color: "#FF0000",
        }),
        expectedColor: "#FF0000",
      },
      {
        name: "user with shorthand color expanded to longhand",
        requestBody: (base: ReturnType<typeof createBaseRequestBody>) => ({
          ...base,
          color: "#fff",
        }),
        expectedColor: "#ffffff",
      },
      {
        name: "user with six-digit color missing the leading #",
        requestBody: (base: ReturnType<typeof createBaseRequestBody>) => ({
          ...base,
          color: "3B82F6",
        }),
        expectedColor: "#3B82F6",
      },
      {
        name: "user with trimmed email",
        requestBody: (base: ReturnType<typeof createBaseRequestBody>) => ({
          ...base,
          email: "  test@example.com  ",
        }),
      },
    ])("$name", async ({ requestBody, expectedColor }) => {
      const request = requestBody(createBaseRequestBody()) as {
        name: string;
        email?: string;
        avatar?: string;
        color?: string;
      };
      const maxOrder = 5;
      const expectedOrder = maxOrder + 1;
      const persistedColor = expectedColor ?? (request.color || null);

      prisma.todoColumn.aggregate.mockResolvedValue({ _max: { order: maxOrder } } as Awaited<ReturnType<typeof prisma.todoColumn.aggregate>>);

      const mockUser = {
        id: "user-123",
        name: request.name,
        email: request.email?.trim() || null,
        avatar: request.avatar || null,
        color: persistedColor,
        todoOrder: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const mockTodoColumn = {
        id: "column-123",
        name: request.name,
        userId: mockUser.id,
        isDefault: true,
        order: expectedOrder,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const userCreate = vi.fn().mockResolvedValue(mockUser);

      prisma.$transaction.mockImplementation(async (callback) => {
        const tx = {
          user: {
            create: userCreate,
          },
          todoColumn: {
            create: vi.fn().mockResolvedValue(mockTodoColumn),
          },
        };
        const result = await callback(tx as unknown as Parameters<Parameters<typeof prisma.$transaction>[0]>[0]);
        return result;
      });

      const event = createMockH3Event({
        body: request,
      });

      const response = await handler(event);

      expect(prisma.todoColumn.aggregate).toHaveBeenCalledWith({
        _max: {
          order: true,
        },
      });

      expect(userCreate).toHaveBeenCalledWith({
        data: {
          name: request.name,
          email: request.email?.trim() || null,
          avatar: request.avatar || null,
          color: persistedColor,
        },
      });

      expect(response).toEqual(mockUser);
    });
  });

  describe("error handling", () => {
    it("rejects a non-string color with 400", async () => {
      const event = createMockH3Event({
        body: { ...createBaseRequestBody(), color: 123 },
      });

      await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("handles database errors", async () => {
      prisma.todoColumn.aggregate.mockResolvedValue({ _max: { order: 0 } } as Awaited<ReturnType<typeof prisma.todoColumn.aggregate>>);
      prisma.$transaction.mockRejectedValue(new Error("Database error"));

      const event = createMockH3Event({
        body: createBaseRequestBody(),
      });

      await expect(handler(event)).rejects.toThrow();
    });
  });
});

describe("normalizeUserColor", () => {
  it.each([
    ["#fff", "#ffffff"],
    ["abc", "#aabbcc"],
    ["#ABC", "#AABBCC"],
    ["#3b82f6", "#3b82f6"],
    ["3B82F6", "#3B82F6"],
    ["  #3b82f6  ", "#3b82f6"],
    ["red", "red"],
  ])("normalizes %s to %s", (input, expected) => {
    expect(normalizeUserColor(input)).toBe(expected);
  });
});

describe("isValidUserColorInput", () => {
  it.each([
    [undefined, true],
    [null, true],
    ["#3b82f6", true],
    [123, false],
    [{ r: 255 }, false],
    [["#fff"], false],
  ])("treats %o as valid=%s", (input, expected) => {
    expect(isValidUserColorInput(input)).toBe(expected);
  });
});
