import type { PrismaClient } from "@prisma/client";

import { beforeEach } from "vitest";
import { mockDeep, mockReset } from "vitest-mock-extended";

const prisma = mockDeep<PrismaClient>();

beforeEach(() => {
  mockReset(prisma);
  prisma.$transaction.mockImplementation(async (arg) => {
    if (typeof arg === "function")
      return arg(prisma);
    return undefined;
  });
});

export default prisma;
