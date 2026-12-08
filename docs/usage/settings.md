---
title: Settings
parent: Usage
layout: default
nav_order: 2
permalink: /usage/settings/
---

# Settings

The Settings area in the app includes Users, Integrations, and client preferences (stored in your browser).

## Users

In **Settings > Users** you manage family members (or other users) that use the app. User data is stored on the server.

- **Add User**: Create a new user with name, optional email, profile color, or optional avatar.
- **Edit**: Change a user’s name, email, color, or avatar.
- **Delete**: Remove a user.

Profile colors are used to identify users on the calendar and in other views when you link events or items to them.

## Integrations

In **Settings > Integrations** you connect external or built-in services. Integration configuration is stored on the server.

Integrations are shown as cards, one per connection. Each card shows the service and a badge for every feature it is used for (for example **Shopping Lists** and **Meal Planning**). Use the toggle on a card to enable or disable the integration, and the edit button to change it.

- **Add Integration**: Choose a service (**iCal ICS Feed**, **Google**, **Shifts**, **Mealie**, **Tandoor**), then enter credentials or options as required (e.g. iCal URL, API key, OAuth). Some integrations have a follow-up step (e.g. **Configure Shifts** for Shifts, **Select Calendars** for Google).
- **Use this integration for**: Services that offer more than one feature (such as Mealie for shopping lists and meal planning) show a checkbox for each feature. All features are ticked for a new integration; untick the ones you don't want. At least one must stay ticked. Services with a single feature don't show this option.
- **Edit**: Update an integration’s name, credentials, options, or features. For security, credential fields are blank when editing; enter new values to change them, or leave blank to keep existing credentials.
- **Delete**: Remove an integration.

For setup details per service (iCal, Google, Shifts, Mealie, Tandoor, etc.), see [Integrations]({{ '/integrations/' | relative_url }}).

## Client preferences

These options are stored in your browser only (in `localStorage`) and are not synced to the server.

- **Color mode**: Light, Dark (if unset by the user it follows the system setting).
- **Font**: System, Inclusive Sans, Noto Sans, EB Garamond, IBM Plex Mono, Ovo, or Handlee.
- **Default view**: The page you land on when opening the app: Calendar, Todo Lists, Shopping Lists, or Meal Planner.
- **Navigation layout**: Where the main navigation appears.
  - **Auto** (default): A sidebar in landscape and a dock along the bottom in portrait. The layout switches automatically when the device rotates.
  - **Sidebar**: Always use the sidebar, regardless of orientation.
  - **Dock**: Always use the bottom dock, regardless of orientation.

  On phone-sized screens, the dock hides while you scroll down and reappears when you scroll up, tap the bottom edge of the screen, or change pages.
- **Show week numbers**: Toggle to show or hide week numbers for shift events.
- **Show meals on calendar**: Show planned meals on the Calendar page. This needs an enabled meal planning integration.
  - **Off** (default): Meals only appear in the Meal Planner.
  - **All-day event**: One all-day event per day that lists that day's meals in meal order.
  - **Day header icon**: A utensils icon in the header of each day that has meals.

  Clicking the event or the icon opens the Meal Planner on that day.
- **Notifications**: On or off. (this feature has not yet been implemented).
