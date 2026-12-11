import { beforeEach, describe, expect, it } from "vitest";

import { createDemoSeed, ensureDemoStore } from "../../../../app/lib/demo";
import { handleDemoApiRequest, isDemoApiUrl } from "../../../../app/lib/demoApi";
import { setBrowserTimezone, setTimezoneRegistered } from "~/types/global";

describe("demoApi handlers", () => {
  beforeEach(() => {
    setTimezoneRegistered(true);
    setBrowserTimezone("America/Chicago");
    const store = ensureDemoStore();
    store.value = createDemoSeed(new Date("2026-12-10T18:00:00Z"));
  });

  it("returns seeded users on GET /api/users", () => {
    const result = handleDemoApiRequest({ method: "GET", url: "/api/users" });
    expect(result.status).toBe(200);
    expect(Array.isArray(result.body)).toBe(true);
    expect((result.body as { id: string }[]).length).toBeGreaterThan(0);
  });

  it("creates and deletes a todo", () => {
    const columns = handleDemoApiRequest({ method: "GET", url: "/api/todo-columns" });
    const columnId = (columns.body as { id: string }[])[0]?.id;
    expect(columnId).toBeTruthy();

    const created = handleDemoApiRequest({
      method: "POST",
      url: "/api/todos",
      body: {
        title: "Demo handler todo",
        description: null,
        completed: false,
        priority: "medium",
        dueDate: null,
        todoColumnId: columnId,
        order: 0,
      },
    });
    expect(created.status).toBe(200);
    const todoId = (created.body as { id: string }).id;
    expect(todoId).toBeTruthy();

    const deleted = handleDemoApiRequest({ method: "DELETE", url: `/api/todos/${todoId}` });
    expect(deleted.status).toBe(200);
  });

  it("creates a shopping list item", () => {
    const lists = handleDemoApiRequest({ method: "GET", url: "/api/shopping-lists" });
    const listId = (lists.body as { id: string }[])[0]?.id;
    expect(listId).toBeTruthy();

    const created = handleDemoApiRequest({
      method: "POST",
      url: `/api/shopping-lists/${listId}/items`,
      body: { name: "Demo milk", quantity: 1 },
    });
    expect(created.status).toBe(200);
    expect((created.body as { name: string }).name).toBe("Demo milk");
  });

  it("creates a calendar event", () => {
    const created = handleDemoApiRequest({
      method: "POST",
      url: "/api/calendar-events",
      body: {
        title: "Demo meetup",
        start: "2026-12-10T18:00:00.000Z",
        end: "2026-12-10T19:00:00.000Z",
        allDay: false,
      },
    });
    expect(created.status).toBe(200);
    expect((created.body as { title: string }).title).toBe("Demo meetup");
  });

  it("updates a user name", () => {
    const users = handleDemoApiRequest({ method: "GET", url: "/api/users" });
    const userId = (users.body as { id: string }[])[0]?.id;
    expect(userId).toBeTruthy();

    const updated = handleDemoApiRequest({
      method: "PUT",
      url: `/api/users/${userId}`,
      body: { name: "Updated Demo User" },
    });
    expect(updated.status).toBe(200);
    expect((updated.body as { name: string }).name).toBe("Updated Demo User");
  });

  it("returns mealie self for connection checks", () => {
    const result = handleDemoApiRequest({
      method: "GET",
      url: "/api/integrations/mealie/api/users/self?integrationId=demo-integration-mealie",
    });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ id: "demo-mealie-user" });
  });

  it("rejects integration create, update, and delete writes", () => {
    const store = ensureDemoStore();
    const before = store.value.integrations.map(integration => ({
      id: integration.id,
      name: integration.name,
      enabled: integration.enabled,
      service: integration.service,
    }));
    const existingId = before[0]?.id;
    expect(existingId).toBeTruthy();

    const created = handleDemoApiRequest({
      method: "POST",
      url: "/api/integrations",
      body: {
        name: "Should Not Create",
        service: "mealie",
        types: ["meal"],
        enabled: true,
      },
    });
    expect(created.status).toBe(400);
    expect(created.body).toMatchObject({
      message: "Integrations can't be changed in the demo.",
    });

    const updated = handleDemoApiRequest({
      method: "PUT",
      url: `/api/integrations/${existingId}`,
      body: { name: "Should Not Rename", enabled: false },
    });
    expect(updated.status).toBe(400);
    expect(updated.body).toMatchObject({
      message: "Integrations can't be changed in the demo.",
    });

    const deleted = handleDemoApiRequest({
      method: "DELETE",
      url: `/api/integrations/${existingId}`,
    });
    expect(deleted.status).toBe(400);
    expect(deleted.body).toMatchObject({
      message: "Integrations can't be changed in the demo.",
    });

    expect(store.value.integrations.map(integration => ({
      id: integration.id,
      name: integration.name,
      enabled: integration.enabled,
      service: integration.service,
    }))).toEqual(before);
  });

  it("returns 404 for unknown api routes", () => {
    const result = handleDemoApiRequest({ method: "GET", url: "/api/does-not-exist" });
    expect(result.status).toBe(404);
  });

  it("creates the next recurring todo when completing one", () => {
    const columns = handleDemoApiRequest({ method: "GET", url: "/api/todo-columns" });
    const columnId = (columns.body as { id: string }[])[0]?.id;
    const created = handleDemoApiRequest({
      method: "POST",
      url: "/api/todos",
      body: {
        title: "Recurring chore",
        description: null,
        completed: false,
        priority: "medium",
        dueDate: "2026-12-10T00:00:00.000Z",
        todoColumnId: columnId,
        order: 0,
        rrule: { freq: "WEEKLY", interval: 1 },
        clientDate: "2026-12-10",
      },
    });
    expect(created.status).toBe(200);
    const todo = created.body as { id: string; recurringGroupId: string | null };
    expect(todo.recurringGroupId).toBeTruthy();

    const completed = handleDemoApiRequest({
      method: "PUT",
      url: `/api/todos/${todo.id}`,
      body: {
        completed: true,
        clientDate: "2026-12-10",
      },
    });
    expect(completed.status).toBe(200);

    const todos = handleDemoApiRequest({ method: "GET", url: "/api/todos" });
    const openRecurring = (todos.body as { title: string; completed: boolean; recurringGroupId: string | null }[])
      .filter(entry => entry.recurringGroupId === todo.recurringGroupId && !entry.completed);
    expect(openRecurring.length).toBeGreaterThanOrEqual(1);
    expect(openRecurring.some(entry => entry.title === "Recurring chore")).toBe(true);
  });

  it("detects demo api urls with base path", () => {
    expect(isDemoApiUrl("/api/users", "/")).toBe(true);
    expect(isDemoApiUrl("/Skylite-UX/demo/api/users", "/Skylite-UX/demo/")).toBe(true);
    expect(isDemoApiUrl("/assets/logo.png", "/")).toBe(false);
  });
});
