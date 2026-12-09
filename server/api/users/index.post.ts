import prisma from "~/lib/prisma";

function normalizeUserColor(color: string) {
  const raw = color.replace("#", "");
  if (/^[0-9A-F]{3}$/i.test(raw)) {
    return `#${raw.split("").map(c => c + c).join("")}`;
  }
  return color;
}

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);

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
    throw createError({
      statusCode: 500,
      message: `Failed to create user: ${error}`,
    });
  }
});
