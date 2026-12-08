---
title: Integrations
parent: Contributing
layout: default
nav_order: 9
permalink: /contributing/integrations/
---

# Integrations

Skylite UX is designed to integrate with various external and self-hosted services. This section covers how to set up and configure integrations for development.

To develop or test an integration, deploy the service yourself by following its official documentation, for example the [Mealie installation](https://docs.mealie.io/documentation/getting-started/installation/installation-checklist/) or [Tandoor Docker installation](https://docs.tandoor.dev/install/docker/) guides. When you add the integration in Settings, its Base URL must be reachable from the dev container.

## Integration Development

### For Self-Hosted Integrations:

1. **Deploy the service** by following its official installation docs
2. **Confirm its Base URL is reachable** from the dev container
3. **Generate an API key** for the service (if applicable)

### For External Integrations:

1. **Obtain API credentials or OAuth credentials** for the external service (if applicable)

### Code Implementation (All Integration Types):

1. **Add a new folder** in `Skylite-UX/app/integrations/` (e.g., `app/integrations/myService/`)
2. **Create your client-side integration file** (e.g., `myServiceShoppingLists.ts`, `myServiceCalendar.ts`)
3. **Add a new folder** in `Skylite-UX/server/integrations/` (e.g., `server/integrations/myService/`)
4. **Create your server-side service files** (`client.ts`, `index.ts`, `types.ts`, etc.)
5. **(Optional) Add a new folder** in `Skylite-UX/server/api/integrations/` if you need proxy API endpoints
6. **(Optional) Create API endpoint file(s)** (e.g., `[...path].ts` for proxy routes) if needed
7. **Add your service** in `Skylite-UX/app/integrations/integrationConfig.ts`:
   - Import your service factory function(s) at the top of the file
   - Add an entry to the `integrationConfigs` array with your integration configuration. One entry per service; list every feature it supports in `types`, each with its own `syncInterval` and `capabilities`
   - Add your service factory to the `serviceFactoryMap` object using the service name as the key. If the creator expects selected feature `types` (like Mealie/Tandoor), use an adapter that forwards `types` from the fifth factory argument—do not register the creator directly
   - **(Optional) Add field filter** to the `fieldFilters` object if needed for shopping integrations
8. **Restart the application** to load the new integration configuration (the config is read at startup)
9. **Add the service in Skylite UX** via Settings > Integrations > Add Integration (the integration will now appear in the list)
10. **Test and commit** as defined in the [Development Workflow]({{ '/contributing/code/' | relative_url }}#development-workflow)

## Integration Configuration

### Defining Your Integration in integrationConfig.ts

```typescript
// 1. Import your service factory function(s) at the top of integrationConfig.ts
import { createTandoorService, getTandoorFieldsForItem } from "./tandoor/tandoor";

// 2. Add your integration config entry to the integrationConfigs array
export const integrationConfigs: IntegrationConfig[] = [
  {
    service: "tandoor", // the name of the service you are integrating
    label: "Tandoor", // shown in the service picker and on integration cards
    // defaultName: "Tandoor", // optional: name for new integrations when left blank (defaults to label)
    types: [
      // one entry per feature: calendar, todo, shopping, meal
      // syncInterval is the time in minutes between syncs for this feature
      { type: "shopping", syncInterval: 5, capabilities: ["add_items", "edit_items"] },
    ],
    settingsFields: [
      // fields used for setting up the integration
      {
        key: "apiKey",
        label: "API Key",
        type: "password" as const,
        placeholder: "Scope needs to be \"read write\"",
        required: true,
        description: "Your Tandoor API key for authentication"
      },
      {
        key: "baseUrl",
        label: "Base URL",
        type: "url" as const,
        placeholder: "http://your-tandoor-instance:port",
        required: true,
        description: "The base URL of your Tandoor instance"
      }
    ],
    icon: "https://cdn.jsdelivr.net/gh/selfhst/icons/svg/tandoor-recipes.svg", // icon URL from selfh.st/icons, or an icon name such as "i-lucide-calendar"
    dialogFields: [
      // fields used for dialog
      {
        key: "name",
        label: "Item Name",
        type: "text" as const,
        placeholder: "Milk, Bread, Apples, etc.",
        required: true,
        canEdit: true,
      },
      {
        key: "quantity",
        label: "Quantity",
        type: "number" as const,
        min: 0,
        canEdit: true,
      },
      {
        key: "unit",
        label: "Unit",
        type: "text" as const,
        placeholder: "Disabled for Tandoor",
        canEdit: false,
      },
    ],
  },
];

// 3. Add your service factory to the serviceFactoryMap object.
// createIntegrationService calls factories as (id, apiKey, baseUrl, settings, types).
// Mealie and Tandoor creators take types as their fourth argument, so forward selected
// feature types through adapters (do not pass createMealieService / createTandoorService
// directly or settings will land in the types slot).
const serviceFactoryMap = {
  // ...existing entries (iCal, google, shifts)...
  mealie: (
    id: string,
    apiKey: string,
    baseUrl: string,
    _settings?: JsonObject,
    types: string[] = [],
  ) => createMealieService(id, apiKey, baseUrl, types),
  tandoor: (
    id: string,
    apiKey: string,
    baseUrl: string,
    _settings?: JsonObject,
    types: string[] = [],
  ) => createTandoorService(id, apiKey, baseUrl, types),
} as const;

// 4. (Optional) Add field filter for shopping integrations
const fieldFilters = {
  mealie: getMealieFieldsForItem,
  tandoor: getTandoorFieldsForItem, // Add your field filter function here if needed
};
```

## Troubleshooting Integrations

### Common Issues

#### Authentication Errors

```bash
# Ensure the service's Base URL is reachable from the dev container
# Ensure correct base URL
# Check token expiration
```

#### Data Sync Issues

```bash
# Check network connectivity
# Verify API endpoints
# Review error logs
# Test with minimal data set
```
