---
title: Meal Planning
parent: Integrations
layout: default
nav_order: 6
permalink: /integrations/meal/
---

# Meal Planning

Meal planning integrations show the meal plan from a connected service in the [Meal Planner]({{ '/usage/meal-planner/' | relative_url }}). You can add, edit, and remove meals, browse recipes, and send a recipe's ingredients to a shopping list.

## General Setup

1. In Skylite UX, go to **Settings > Integrations > Add Integration**
2. Choose the service you are setting up
3. Enter the **API Key** and **Base URL** for the service
4. Under **Use this integration for**, tick **Meal Planning** and any other features you want from this service (for example **Shopping Lists**)
5. Save the integration

---

## Mealie

[Mealie](https://github.com/mealie-recipes/mealie/) is a self-hosted recipe manager and meal planner. The Mealie integration syncs your household's meal plan to Skylite UX.

### Capabilities

- **View meals**: See the household meal plan in month, week, day, and agenda views
- **Add, edit, and remove meals**: Plan meals with a recipe or a free-text title, plus an optional note
- **Recipe search**: Search your Mealie recipes when planning a meal
- **Random recipe**: Pick a random recipe from Mealie when planning a meal
- **Recipe view**: See ingredients and steps full screen, and check them off as you cook
- **Add to shopping list**: Add all or some of a recipe's ingredients to one of your Mealie shopping lists

Meal types follow Mealie: breakfast, lunch, dinner, side, snack, drink, and dessert.

### Setup Instructions

1. If you already have a Mealie integration for shopping lists, edit it in **Settings > Integrations**, tick **Meal Planning** under **Use this integration for**, and save. Otherwise, get an API key from your Mealie instance:
   - Log in to your Mealie instance
   - Navigate to **Settings > API Tokens**
   - Create a new API token
   - Copy the API key (you won't be able to see it again)
2. Follow the [general setup instructions](#general-setup) above.

### Shopping lists and meal planning

One Mealie integration can serve both shopping lists and meal planning. Tick **Shopping Lists**, **Meal Planning**, or both under **Use this integration for**. The API key and URL are stored once on that integration, and the card in **Settings > Integrations** shows a badge for each ticked feature. Unticking a feature removes it from Skylite UX without affecting the other.

### Troubleshooting

- **Connection errors**: Verify your Base URL is correct and reachable from your Skylite UX instance
- **Authentication errors**: Make sure your API token is valid and belongs to a user in the household whose meal plan you want to see
- **Recipe photos missing**: Photos load through Skylite UX from your Mealie instance; check that the recipe has an image in Mealie
- **Meals not updating**: Meals sync every 10 minutes and immediately after changes made in Skylite UX

---

## Tandoor

[Tandoor Recipes](https://github.com/TandoorRecipes/recipes) is a self-hosted recipe manager and meal planner. The Tandoor integration syncs your space's meal plan to Skylite UX.

### Capabilities

- **View meals**: See the Tandoor meal plan in month, week, day, and agenda views
- **Add, edit, and remove meals**: Plan meals with a recipe or a free-text title, plus an optional note
- **Recipe search**: Search your Tandoor recipes when planning a meal
- **Random recipe**: Pick a random recipe from Tandoor when planning a meal
- **Recipe view**: See ingredients and steps full screen, and check them off as you cook
- **Add to shopping list**: Add all or some of a recipe's ingredients to your Tandoor shopping list

### Meal types

Tandoor lets you define your own meal types, while Skylite UX uses breakfast, lunch, dinner, side, snack, drink, and dessert. Tandoor meal types with one of those names (in any letter case) show as that type. Other Tandoor meal types show as dinner. When you save a meal in Skylite UX with a type Tandoor doesn't have yet, Skylite UX creates that meal type in Tandoor.

Meals saved to Tandoor are given a time from their meal type, so they show at a sensible time in Tandoor's meal plan. Meal types Skylite UX creates use these defaults: breakfast 8:00, lunch 12:00, snack 15:00, dinner and side 18:00, dessert 19:00, and drink 12:00. If a matching Tandoor meal type has no time, Skylite UX fills in the default; a time you set in Tandoor is always kept. Skylite UX itself still shows meals as all-day, and Mealie meal plans have no times.

### Setup Instructions

1. If you already have a Tandoor integration for shopping lists, edit it in **Settings > Integrations**, tick **Meal Planning** under **Use this integration for**, and save. Otherwise, create an API token in Tandoor:
   - Log in to your Tandoor instance
   - Open your user menu and go to **Settings > API**
   - Create a token with the **read write** scope
   - Copy the token
2. Follow the [general setup instructions](#general-setup) above.

### Troubleshooting

- **Connection errors**: Verify your Base URL is correct and reachable from your Skylite UX instance
- **Authentication errors**: Make sure the API token has the **read write** scope
- **Recipe photos missing**: Photos load through Skylite UX from your Tandoor instance; check that the recipe has an image in Tandoor
- **Meals not updating**: Meals sync every 10 minutes and immediately after changes made in Skylite UX
