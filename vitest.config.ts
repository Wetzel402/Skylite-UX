import { defineVitestProject } from "@nuxt/test-utils/config";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    maxWorkers: 4,
    coverage: {
      include: ["app/**", "server/**"],
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/.nuxt/**",
        "**/coverage/**",
        "**/*.config.*",
        "**/nuxt.config.*",
        "**/vitest.config.*",
        "**/tsconfig*.json",
        "docs/**",
        "**/*.d.ts",
        "**/__mocks__/**",
        "**/test/**",
        "app/lib/prisma.ts",
        "app/types/calendar.ts",
        "app/types/database.ts",
        "app/types/forms.ts",
        "app/types/recurrence.ts",
        "app/types/sync.ts",
        "app/integrations/**/types.ts",
        "server/integrations/**/types.ts",
        "server/integrations/**/index.ts",
        "server/plugins/01.logging.ts",
      ],
    },
    projects: [
      {
        resolve: {
          alias: { "~": fileURLToPath(new URL("./app", import.meta.url)) },
        },
        test: {
          name: "unit",
          include: ["test/unit/**/*.{test,spec}.ts"],
          environment: "node",
          setupFiles: ["./test/unit/setup.ts"],
        },
      },
      await defineVitestProject({
        test: {
          name: "nuxt",
          include: ["test/nuxt/**/*.{test,spec}.ts"],
          environment: "nuxt",
          hookTimeout: 240_000,
          setupFiles: ["./test/nuxt/setup-global.ts"],
          environmentOptions: {
            nuxt: {
              mock: {
                intersectionObserver: true,
                indexedDb: true,
              },
            },
          },
        },
      }),
      {
        test: {
          name: "e2e",
          include: ["test/e2e/**/*.{test,spec}.ts"],
          environment: "node",
          testTimeout: 60_000,
          hookTimeout: 180_000,
          pool: "forks",
          fileParallelism: false,
          globalSetup: ["./test/e2e/globalSetup.ts"],
          setupFiles: ["./test/e2e/setup.ts"],
        },
      },
    ],
  },
});
