import prisma from "~/lib/prisma";

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);

    const maxOrder = await prisma.shoppingList.aggregate({
      _max: {
        order: true,
      },
    });

    const shoppingList = await prisma.shoppingList.create({
      data: {
        name: body.name,
        order: (maxOrder._max.order ?? -1) + 1,
        items: {
          create: body.items || [],
        },
      },
      include: {
        items: true,
        _count: {
          select: { items: true },
        },
      },
    });

    return shoppingList;
  }
  catch (error) {
    throw createError({
      statusCode: 500,
      message: `Failed to create shopping list: ${error}`,
    });
  }
});
