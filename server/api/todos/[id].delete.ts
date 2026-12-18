import { parseAppDateInput, startOfAppCalendarDay } from "~/lib/appTimezone";
import prisma from "~/lib/prisma";

import type { ICalEvent } from "../../../app/types/calendar";

import { calculateNextDueDate } from "../../utils/rrule";

export default defineEventHandler(async (event) => {
  try {
    const id = getRouterParam(event, "id");
    const query = getQuery(event);
    const stopRecurrence = query.stopRecurrence === "true";
    const clientDate = query.clientDate as string | undefined;

    if (!id) {
      throw createError({
        statusCode: 400,
        message: "Todo ID is required",
      });
    }

    const todo = await prisma.todo.findUnique({
      where: { id },
    });

    if (!todo) {
      throw createError({
        statusCode: 404,
        message: "Todo not found",
      });
    }

    if (todo.recurringGroupId && todo.rrule && !stopRecurrence && !todo.completed) {
      const todoRrule = todo.rrule as ICalEvent["rrule"];

      let seriesStart = todoRrule?.seriesDtstart
        ? new Date(todoRrule.seriesDtstart)
        : null;

      if (!seriesStart || Number.isNaN(seriesStart.getTime())) {
        const firstTodo = await prisma.todo.findFirst({
          where: {
            recurringGroupId: todo.recurringGroupId,
          },
          orderBy: {
            createdAt: "asc",
          },
        });

        if (!firstTodo || !firstTodo.dueDate) {
          throw createError({
            statusCode: 500,
            message: "Failed to find original DTSTART for recurring todo",
          });
        }

        seriesStart = new Date(firstTodo.dueDate);
      }

      seriesStart = startOfAppCalendarDay(seriesStart);
      const seriesDtstart = seriesStart.toISOString();

      const referenceDate = clientDate
        ? parseAppDateInput(clientDate)
        : null;

      const nextDueDate = calculateNextDueDate(
        todoRrule,
        seriesStart,
        todo.dueDate,
        referenceDate,
      );

      await prisma.$transaction(async (tx) => {
        await tx.todo.delete({ where: { id } });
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
      });
    }
    else if (todo.recurringGroupId && todo.rrule && todo.completed) {
      const todoRrule = todo.rrule as ICalEvent["rrule"];

      await prisma.$transaction(async (tx) => {
        let seriesStart = todoRrule?.seriesDtstart
          ? new Date(todoRrule.seriesDtstart)
          : null;

        if (!seriesStart || Number.isNaN(seriesStart.getTime())) {
          const firstTodo = await tx.todo.findFirst({
            where: {
              recurringGroupId: todo.recurringGroupId,
              dueDate: { not: null },
            },
            orderBy: {
              dueDate: "asc",
            },
          });

          if (firstTodo?.dueDate)
            seriesStart = new Date(firstTodo.dueDate);
        }

        if (seriesStart && !Number.isNaN(seriesStart.getTime())) {
          const seriesDtstart = startOfAppCalendarDay(seriesStart).toISOString();
          const siblings = await tx.todo.findMany({
            where: {
              recurringGroupId: todo.recurringGroupId,
              id: { not: id },
            },
          });

          for (const sibling of siblings) {
            const siblingRrule = sibling.rrule as ICalEvent["rrule"];
            const existing = siblingRrule?.seriesDtstart
              ? new Date(siblingRrule.seriesDtstart)
              : null;
            if (!existing || Number.isNaN(existing.getTime())) {
              await tx.todo.update({
                where: { id: sibling.id },
                data: {
                  rrule: {
                    ...(siblingRrule || {}),
                    seriesDtstart,
                  },
                },
              });
            }
          }
        }

        await tx.todo.delete({ where: { id } });
      });
    }
    else {
      await prisma.todo.delete({
        where: { id },
      });
    }

    return { success: true };
  }
  catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    throw createError({
      statusCode: 500,
      message: `Failed to delete todo: ${error}`,
    });
  }
});
