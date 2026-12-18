import prisma from "~/lib/prisma";

import { isValidUserColorInput, normalizeUserColor } from "../../utils/normalizeUserColor";

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);

    if (!isValidUserColorInput(body.color)) {
      throw createError({ statusCode: 400, message: "User color must be a string" });
    }

    const maxOrder = await prisma.todoColumn.aggregate({
      _max: {
        order: true,
      },
    });

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: body.name,
          email: body.email && body.email.trim() ? body.email.trim() : null,
          avatar: body.avatar || null,
          color: body.color ? normalizeUserColor(body.color) : null,
        },
      });

      const todoColumn = await tx.todoColumn.create({
        data: {
          name: user.name,
          userId: user.id,
          isDefault: true,
          order: ((maxOrder._max?.order) || 0) + 1,
        },
      });

      return { user, todoColumn };
    });

    return result.user;
  }
  catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    throw createError({
      statusCode: 500,
      message: `Failed to create user: ${error}`,
    });
  }
});
