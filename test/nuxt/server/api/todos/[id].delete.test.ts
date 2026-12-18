import { Prisma } from "@prisma/client";
import { createMockH3Event } from "~~/test/nuxt/mocks/h3Event";
import { useH3TestUtils } from "~~/test/nuxt/setup";
import { describe, expect, it, vi } from "vitest";

import prisma from "~/lib/__mocks__/prisma";
import handler from "~~/server/api/todos/[id].delete";

import type { ICalEvent } from "~/types/calendar";
import { calculateNextDueDate } from "~~/server/utils/rrule";
import type { PrismaTransactionMock } from "~~/test/types/mocks";

const { defineEventHandler } = useH3TestUtils();

vi.mock("~/lib/prisma");

vi.mock("~~/server/utils/rrule", () => ({
  calculateNextDueDate: vi.fn(
    (_rrule, originalDTSTART, _previousDueDate, referenceDate) => {
      const nextDate = new Date(referenceDate || originalDTSTART || new Date());
      nextDate.setDate(nextDate.getDate() + 1);
      return nextDate;
    },
  ),
}));

describe("dELETE /api/todos/[id]", () => {

  it("is registered as an event handler", () =>
    expect(defineEventHandler).toHaveBeenCalled());

  const createBaseTodo = (overrides = {}) => ({
    id: "todo-1",
    title: "Test Todo",
    description: "Test Description",
    priority: "MEDIUM" as const,
    dueDate: new Date("2025-11-25"),
    todoColumnId: "column-1",
    order: 1,
    completed: false,
    recurringGroupId: null,
    rrule: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  describe("deletes todo successfully", () => {
    it.each([
      {
        name: "non-recurring todo",
        params: { id: "todo-1" },
        query: {},
        mockTodo: createBaseTodo(),
      },
      {
        name: "recurring todo with stopRecurrence=true",
        params: { id: "todo-1" },
        query: { stopRecurrence: "true" },
        mockTodo: createBaseTodo({
          recurringGroupId: "group-1",
          rrule: { freq: "DAILY", interval: 1 } as ICalEvent["rrule"],
        }),
      },
      {
        name: "recurring todo and creates next instance",
        params: { id: "todo-1" },
        query: { clientDate: "2025-11-25" },
        mockTodo: createBaseTodo({
          recurringGroupId: "group-1",
          rrule: { freq: "DAILY", interval: 1 } as ICalEvent["rrule"],
        }),
      },
    ])("$name", async ({ params, query, mockTodo }) => {
      const maxOrder = 5;
      const expectRecurrence
        = query.stopRecurrence !== "true" && mockTodo.recurringGroupId !== null;

      prisma.todo.findUnique.mockResolvedValue(mockTodo);
      prisma.todo.delete.mockResolvedValue(mockTodo);

      const txMock: PrismaTransactionMock = {
        todo: {
          aggregate: vi.fn().mockResolvedValue({ _max: { order: maxOrder } }),
          delete: vi.fn().mockResolvedValue(mockTodo),
          create: vi.fn().mockResolvedValue({ ...mockTodo, id: "todo-2" }),
          findFirst: vi.fn().mockResolvedValue(
            createBaseTodo({
              id: "todo-0",
              dueDate: new Date("2025-11-25"),
            }),
          ),
          findMany: vi.fn().mockResolvedValue([]),
          update: vi.fn().mockResolvedValue(mockTodo),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };

      if (expectRecurrence) {
        prisma.todo.findFirst.mockResolvedValue(
          createBaseTodo({
            id: "todo-0",
            dueDate: new Date("2025-11-25"),
          }),
        );
        prisma.$transaction.mockImplementation(async (callback) => {
          return await callback(txMock as unknown as Parameters<Parameters<typeof prisma.$transaction>[0]>[0]);
        });
      }

      const event = createMockH3Event({
        params,
        query,
      });

      const response = await handler(event);

      expect(prisma.todo.findUnique).toHaveBeenCalledWith({
        where: { id: params.id },
      });

      if (expectRecurrence) {
        expect(txMock.todo.aggregate).toHaveBeenCalledWith({
          where: {
            todoColumnId: mockTodo.todoColumnId,
            completed: false,
          },
          _max: {
            order: true,
          },
        });
        expect(txMock.todo.delete).toHaveBeenCalledWith({
          where: { id: params.id },
        });
        expect(txMock.todo.create).toHaveBeenCalledWith({
          data: {
            title: mockTodo.title,
            description: mockTodo.description,
            priority: mockTodo.priority,
            dueDate: expect.any(Date),
            todoColumnId: mockTodo.todoColumnId,
            order: maxOrder + 1,
            recurringGroupId: mockTodo.recurringGroupId,
            rrule: expect.objectContaining({
              ...(mockTodo.rrule ?? {}),
              seriesDtstart: expect.any(String),
            }),
            completed: false,
          },
        });
      }
      else {
        expect(prisma.todo.delete).toHaveBeenCalledWith({
          where: { id: params.id },
        });
      }

      expect(response).toEqual({ success: true });
    });
  });

  it("deleting a completed recurring occurrence does not create another successor", async () => {
    const mockTodo = createBaseTodo({
      completed: true,
      recurringGroupId: "group-1",
      rrule: { freq: "DAILY", interval: 1 } as ICalEvent["rrule"],
      dueDate: new Date("2025-11-20"),
    });
    const sibling = createBaseTodo({
      id: "todo-2",
      completed: false,
      recurringGroupId: "group-1",
      rrule: { freq: "DAILY", interval: 1 } as ICalEvent["rrule"],
      dueDate: new Date("2025-11-26"),
    });
    const txMock: PrismaTransactionMock = {
      todo: {
        aggregate: vi.fn(),
        delete: vi.fn().mockResolvedValue(mockTodo),
        create: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(mockTodo),
        findMany: vi.fn().mockResolvedValue([sibling]),
        update: vi.fn().mockResolvedValue(sibling),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    prisma.todo.findUnique.mockResolvedValue(mockTodo);
    prisma.$transaction.mockImplementation(async (callback) => {
      return await callback(txMock as unknown as Parameters<Parameters<typeof prisma.$transaction>[0]>[0]);
    });
    vi.mocked(calculateNextDueDate).mockClear();

    const event = createMockH3Event({
      params: { id: "todo-1" },
      query: { clientDate: "2025-11-25" },
    });

    const response = await handler(event);

    expect(response).toEqual({ success: true });
    expect(txMock.todo.delete).toHaveBeenCalledWith({ where: { id: "todo-1" } });
    expect(txMock.todo.update).toHaveBeenCalledWith({
      where: { id: "todo-2" },
      data: {
        rrule: expect.objectContaining({
          freq: "DAILY",
          interval: 1,
          seriesDtstart: expect.any(String),
        }),
      },
    });
    expect(txMock.todo.create).not.toHaveBeenCalled();
    expect(prisma.todo.create).not.toHaveBeenCalled();
    expect(calculateNextDueDate).not.toHaveBeenCalled();
  });

  it("recurring todo with until - last occurrence does not create next", async () => {
    vi.mocked(calculateNextDueDate).mockReturnValueOnce(null);

    const mockTodo = createBaseTodo({
      recurringGroupId: "group-1",
      rrule: {
        freq: "DAILY",
        interval: 1,
        until: "2025-11-30",
      } as ICalEvent["rrule"],
      dueDate: new Date("2025-11-30"),
    });

    const txMock: PrismaTransactionMock = {
      todo: {
        aggregate: vi.fn().mockResolvedValue({ _max: { order: 5 } }),
        delete: vi.fn().mockResolvedValue(mockTodo),
        create: vi.fn().mockResolvedValue({ ...mockTodo, id: "todo-2" }),
        findFirst: vi.fn().mockResolvedValue(
          createBaseTodo({
            id: "todo-0",
            dueDate: new Date("2025-11-25"),
          }),
        ),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue(mockTodo),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };

    prisma.todo.findUnique.mockResolvedValue(mockTodo);
    prisma.todo.findFirst.mockResolvedValue(
      createBaseTodo({
        id: "todo-0",
        dueDate: new Date("2025-11-25"),
      }),
    );
    prisma.$transaction.mockImplementation(async (callback) => {
      return await callback(txMock as unknown as Parameters<Parameters<typeof prisma.$transaction>[0]>[0]);
    });

    const event = createMockH3Event({
      params: { id: "todo-1" },
      query: {},
    });

    const response = await handler(event);

    expect(prisma.todo.findUnique).toHaveBeenCalledWith({
      where: { id: "todo-1" },
    });
    expect(txMock.todo.delete).toHaveBeenCalledWith({
      where: { id: "todo-1" },
    });
    expect(txMock.todo.create).not.toHaveBeenCalled();
    expect(response).toEqual({ success: true });
  });

  it("recurring todo with count - last occurrence does not create next", async () => {
    vi.mocked(calculateNextDueDate).mockReturnValueOnce(null);

    const mockTodo = createBaseTodo({
      recurringGroupId: "group-1",
      rrule: {
        freq: "WEEKLY",
        interval: 1,
        count: 3,
        seriesDtstart: "2025-12-12T06:00:00.000Z",
      } as ICalEvent["rrule"],
      dueDate: new Date("2025-12-26"),
    });

    const txMock: PrismaTransactionMock = {
      todo: {
        aggregate: vi.fn().mockResolvedValue({ _max: { order: 5 } }),
        delete: vi.fn().mockResolvedValue(mockTodo),
        create: vi.fn().mockResolvedValue({ ...mockTodo, id: "todo-2" }),
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue(mockTodo),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };

    prisma.todo.findUnique.mockResolvedValue(mockTodo);
    prisma.$transaction.mockImplementation(async (callback) => {
      return await callback(txMock as unknown as Parameters<Parameters<typeof prisma.$transaction>[0]>[0]);
    });

    const event = createMockH3Event({
      params: { id: "todo-1" },
      query: {},
    });

    const response = await handler(event);

    expect(prisma.todo.findFirst).not.toHaveBeenCalled();
    expect(calculateNextDueDate).toHaveBeenCalledWith(
      mockTodo.rrule,
      expect.any(Date),
      mockTodo.dueDate,
      null,
    );
    expect(txMock.todo.delete).toHaveBeenCalledWith({
      where: { id: "todo-1" },
    });
    expect(txMock.todo.create).not.toHaveBeenCalled();
    expect(response).toEqual({ success: true });
  });

  it("stamps seriesDtstart on spawned successor", async () => {
    const nextDue = new Date("2025-12-19");
    vi.mocked(calculateNextDueDate).mockReturnValueOnce(nextDue);

    const mockTodo = createBaseTodo({
      recurringGroupId: "group-1",
      rrule: {
        freq: "WEEKLY",
        interval: 1,
        count: 3,
      } as ICalEvent["rrule"],
      dueDate: new Date("2025-12-12"),
    });

    const seriesStart = createBaseTodo({
      id: "todo-0",
      dueDate: new Date("2025-12-12"),
    });

    const txMock: PrismaTransactionMock = {
      todo: {
        aggregate: vi.fn().mockResolvedValue({ _max: { order: 1 } }),
        delete: vi.fn().mockResolvedValue(mockTodo),
        create: vi.fn().mockResolvedValue({ ...mockTodo, id: "todo-2", dueDate: nextDue }),
        findFirst: vi.fn().mockResolvedValue(seriesStart),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue(mockTodo),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };

    prisma.todo.findUnique.mockResolvedValue(mockTodo);
    prisma.todo.findFirst.mockResolvedValue(seriesStart);
    prisma.$transaction.mockImplementation(async (callback) => {
      return await callback(txMock as unknown as Parameters<Parameters<typeof prisma.$transaction>[0]>[0]);
    });

    const event = createMockH3Event({
      params: { id: "todo-1" },
      query: {},
    });

    await handler(event);

    expect(txMock.todo.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        dueDate: nextDue,
        rrule: expect.objectContaining({
          freq: "WEEKLY",
          interval: 1,
          count: 3,
          seriesDtstart: expect.any(String),
        }),
      }),
    });
  });

  describe("error handling", () => {
    it("throws 400 when id is missing", async () => {
      const event = createMockH3Event({
        params: {},
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("throws 404 when todo not found", async () => {
      prisma.todo.findUnique.mockResolvedValue(null);

      const event = createMockH3Event({
        params: { id: "nonexistent" },
      });

      await expect(handler(event)).rejects.toThrow();
    });

    it("returns 500 when recurring todo has no first todo or first todo has no dueDate", async () => {
      const recurringTodo = createBaseTodo({
        recurringGroupId: "group-1",
        rrule: { freq: "DAILY", interval: 1 } as ICalEvent["rrule"],
      });
      prisma.todo.findUnique.mockResolvedValue(recurringTodo);
      prisma.todo.findFirst.mockResolvedValue(null);

      const event = createMockH3Event({
        params: { id: "todo-1" },
        query: {},
      });

      await expect(handler(event)).rejects.toThrow(
        "Failed to find original DTSTART for recurring todo",
      );
    });
  });
});
