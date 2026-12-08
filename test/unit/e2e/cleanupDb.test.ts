import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  calendarEvent: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  todoColumn: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  todo: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  shoppingList: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  integration: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  user: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
  $disconnect: vi.fn().mockResolvedValue(undefined),
}));

const PrismaClient = vi.hoisted(() => vi.fn(function () {
  return prismaMock;
}));

vi.mock("@prisma/client", () => ({
  PrismaClient,
}));

const { cleanupE2eDb, resolveE2eDatabaseUrl } = await import("../../../test/e2e/cleanupDb");

describe("resolveE2eDatabaseUrl", () => {
  const original = process.env.DATABASE_URL;

  beforeEach(() => {
    process.env.DATABASE_URL = "postgresql://process/db-a";
  });

  afterEach(() => {
    if (original === undefined)
      delete process.env.DATABASE_URL;
    else
      process.env.DATABASE_URL = original;
  });

  it("prefers the test server env override over process.env", () => {
    expect(resolveE2eDatabaseUrl({
      env: { DATABASE_URL: "postgresql://options/db-b" },
    })).toBe("postgresql://options/db-b");
  });

  it("falls back to process.env when options omit DATABASE_URL", () => {
    expect(resolveE2eDatabaseUrl({ env: {} })).toBe("postgresql://process/db-a");
    expect(resolveE2eDatabaseUrl()).toBe("postgresql://process/db-a");
  });
});

describe("cleanupE2eDb", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("connects with the explicit test-server database URL", async () => {
    await cleanupE2eDb("postgresql://options/db-b");

    expect(PrismaClient).toHaveBeenCalledWith({
      datasourceUrl: "postgresql://options/db-b",
    });
    expect(prismaMock.$disconnect).toHaveBeenCalledOnce();
  });

  it("skips cleanup when no database URL is available", async () => {
    const previous = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      await cleanupE2eDb();
      expect(PrismaClient).not.toHaveBeenCalled();
    }
    finally {
      if (previous === undefined)
        delete process.env.DATABASE_URL;
      else
        process.env.DATABASE_URL = previous;
    }
  });
});
