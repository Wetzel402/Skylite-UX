import prisma from "~/lib/prisma";

function normalizeUserColor(color: string) {
  const raw = color.replace("#", "");
  if (/^[0-9A-F]{3}$/i.test(raw)) {
    return `#${raw.split("").map(c => c + c).join("")}`;
  }
  return color;
}

export default defineEventHandler(async (event) => {
  const id = event.context.params?.id;
  if (!id) {
    throw createError({ statusCode: 400, message: "User ID is required" });
  }
  const body = await readBody(event);

  try {
    const [updatedUser] = await prisma.$transaction([
      prisma.user.update({
        where: { id },
        data: {
          name: body.name,
          email: body.email === undefined
            ? undefined
            : body.email && body.email.trim()
              ? body.email.trim()
              : null,
          avatar: body.avatar === undefined ? undefined : body.avatar || null,
          color: body.color === undefined
            ? undefined
            : body.color
              ? normalizeUserColor(body.color)
              : null,
          todoOrder: body.todoOrder ?? undefined,
        },
      }),
      ...(body.name
        ? [
            prisma.todoColumn.updateMany({
              where: { userId: id },
              data: { name: body.name },
            }),
          ]
        : []),
    ]);
    return updatedUser;
  }
  catch (error) {
    throw createError({
      statusCode: 500,
      message: `Failed to update user: ${error}`,
    });
  }
});
