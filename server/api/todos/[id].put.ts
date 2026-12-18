import { Prisma } from "@prisma/client";

import { parseAppDateInput, startOfAppCalendarDay } from "~/lib/appTimezone";
import prisma from "~/lib/prisma";

import type { ICalEvent } from "../../../app/types/calendar";

import { calculateNextDueDate } from "../../utils/rrule";

export default defineEventHandler(async (event) => {
  try {
    const id = getRouterParam(event, "id");
    const body = await readBody(event);

    if (!id) {
      throw createError({
        statusCode: 400,
        message: "Todo ID is required",
      });
    }

    const currentTodo = await prisma.todo.findUnique({
      where: { id },
    });

    if (!currentTodo) {
      throw createError({
        statusCode: 404,
        message: "Todo not found",
      });
    }

    let rrule: ICalEvent["rrule"] | null = null;
    if (body.rrule !== undefined) {
      rrule = body.rrule as ICalEvent["rrule"] | null;
    }
    else if (currentTodo.rrule) {
      rrule = currentTodo.rrule as ICalEvent["rrule"];
    }

    const recurringGroupId = rrule
      ? currentTodo.recurringGroupId || crypto.randomUUID()
      : null;

    const updateData = {
      title: body.title,
      description: body.description,
      completed: body.completed,
      priority: body.priority,
      dueDate:
        body.dueDate !== undefined
          ? body.dueDate
            ? new Date(body.dueDate)
            : null
          : currentTodo.dueDate,
      todoColumnId: body.todoColumnId,
      order: body.order,
      rrule: rrule ?? Prisma.JsonNull,
      recurringGroupId,
    };

    const updateInclude = {
      todoColumn: {
        select: {
          id: true,
          name: true,
          order: true,
          isDefault: true,
          user: {
            select: {
              id: true,
              name: true,
              avatar: true,
            },
          },
        },
      },
    };

    if (body.completed && !currentTodo.completed && rrule) {
      return await prisma.$transaction(async (tx) => {
        const claim = await tx.todo.updateMany({
          where: { id, completed: false },
          data: { completed: true },
        });
        const completedByThisRequest = claim.count > 0;

        const todo = await tx.todo.update({
          where: { id },
          data: updateData,
          include: updateInclude,
        });

        if (
          completedByThisRequest
          && todo.recurringGroupId
          && todo.rrule
        ) {
          const pendingSuccessor = await tx.todo.findFirst({
            where: {
              recurringGroupId: todo.recurringGroupId,
              completed: false,
              id: { not: todo.id },
            },
          });

          if (!pendingSuccessor) {
            const todoRrule = todo.rrule as ICalEvent["rrule"];

            let seriesStart = todoRrule?.seriesDtstart
              ? new Date(todoRrule.seriesDtstart)
              : null;

            if (!seriesStart || Number.isNaN(seriesStart.getTime())) {
              const firstTodo = await tx.todo.findFirst({
                where: {
                  recurringGroupId: todo.recurringGroupId,
                },
                orderBy: {
                  createdAt: "asc",
                },
              });

              if (firstTodo?.dueDate)
                seriesStart = new Date(firstTodo.dueDate);
              else if (todo.dueDate)
                seriesStart = new Date(todo.dueDate);
            }

            if (seriesStart && !Number.isNaN(seriesStart.getTime())) {
              const originalDTSTART = startOfAppCalendarDay(seriesStart);
              const referenceDate = body.clientDate
                ? parseAppDateInput(body.clientDate)
                : null;

              const nextDueDate = calculateNextDueDate(
                todoRrule,
                originalDTSTART,
                todo.dueDate,
                referenceDate,
              );

              if (nextDueDate !== null) {
                const maxOrder = await tx.todo.aggregate({
                  where: {
                    todoColumnId: todo.todoColumnId || null,
                    completed: false,
                  },
                  _max: {
                    order: true,
                  },
                });

                const existingSeriesDtstart = todoRrule?.seriesDtstart
                  ? new Date(todoRrule.seriesDtstart)
                  : null;
                const seriesDtstart
                  = existingSeriesDtstart && !Number.isNaN(existingSeriesDtstart.getTime())
                    ? todoRrule!.seriesDtstart!
                    : originalDTSTART.toISOString();

                await tx.todo.create({
                  data: {
                    title: todo.title,
                    description: todo.description,
                    priority: todo.priority,
                    dueDate: nextDueDate,
                    todoColumnId: todo.todoColumnId,
                    order: (maxOrder._max.order || 0) + 1,
                    recurringGroupId: todo.recurringGroupId,
                    rrule: {
                      ...(todoRrule || {}),
                      seriesDtstart,
                    },
                    completed: false,
                  },
                });
              }
            }
          }
        }

        return todo;
      });
    }

    return await prisma.todo.update({
      where: { id },
      data: updateData,
      include: updateInclude,
    });
  }
  catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    throw createError({
      statusCode: 500,
      message: `Failed to update todo: ${error}`,
    });
  }
});
