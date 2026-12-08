import type { Integration } from "~/types/database";
import type { IntegrationConfig } from "~/types/integrations";

import { createIntegrationService, getIntegrationCapabilities } from "~/types/integrations";

export async function getConnectionTestError(
  config: IntegrationConfig,
  integration: Pick<Integration, "types" | "service" | "apiKey" | "baseUrl" | "name" | "icon" | "settings">,
): Promise<string | null> {
  if (getIntegrationCapabilities(config).includes("oauth"))
    return null;

  const integrationService = await createIntegrationService({
    ...integration,
    id: "temp",
    enabled: true,
    name: integration.name || "Temp",
    icon: integration.icon || null,
    settings: integration.settings ?? {},
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  if (!integrationService)
    return `Unsupported integration service: ${integration.service}`;

  if (await integrationService.testConnection?.())
    return null;
  const status = await integrationService.getStatus();
  return `Connection test failed: ${status.error || "Unknown error"}`;
}
