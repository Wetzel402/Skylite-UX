import type { LogLevel } from "consola";

import { useRuntimeConfig } from "#imports";
import { consola } from "consola";
import { defineNitroPlugin } from "nitropack/runtime/plugin";

export default defineNitroPlugin(() => {
  const config = useRuntimeConfig();
  const logLevel = config.public?.logLevel;

  consola.level = logLevel as unknown as LogLevel;

  consola.start(`Server log level configured to: ${logLevel}`);

  const appTz = config.public?.tz;
  const serverTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (appTz && serverTz !== appTz) {
    consola.warn(
      `Server timezone ${serverTz} differs from NUXT_PUBLIC_TZ ${appTz}; server-rendered calendar dates may be off by a day. Start via the Docker image or npm run dev, or set TZ=${appTz}.`,
    );
  }
});
