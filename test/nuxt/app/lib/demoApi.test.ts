import { beforeEach, describe, expect, it } from "vitest";

import { createDemoSeed, ensureDemoStore, setNuxtData } from "../../../../app/lib/demo";
import { handleDemoApiRequest, isDemoApiUrl } from "../../../../app/lib/demoApi";
import { setBrowserTimezone, setTimezoneRegistered } from "~/types/global";
import { getIntegrationCacheKey } from "~/types/sync";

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

  it("expands weekly recurring calendar events on GET", () => {
    const created = handleDemoApiRequest({
      method: "POST",
      url: "/api/calendar-events",
      body: {
        title: "Weekly standup",
        start: "2026-12-10T18:00:00.000Z",
        end: "2026-12-10T19:00:00.000Z",
        allDay: false,
        ical_event: {
          uid: "demo-weekly-standup",
          summary: "Weekly standup",
          description: "",
          location: "",
          rrule: { freq: "WEEKLY", interval: 1 },
        },
      },
    });
    expect(created.status).toBe(200);
    const masterId = (created.body as { id: string }).id;

    const listed = handleDemoApiRequest({
      method: "GET",
      url: "/api/calendar-events?start=2026-12-01T00:00:00.000Z&end=2027-01-15T00:00:00.000Z",
    });
    expect(listed.status).toBe(200);
    const occurrences = (listed.body as { id: string; start: string; title: string }[])
      .filter(event => event.id === masterId || event.id.startsWith(`${masterId}-`));
    expect(occurrences.length).toBeGreaterThan(1);
    expect(occurrences.every(event => event.title === "Weekly standup")).toBe(true);
    const starts = occurrences.map(event => String(event.start));
    expect(new Set(starts).size).toBe(starts.length);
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

  it("publishes updated user snapshots into the calendar integration cache", () => {
    const store = ensureDemoStore();
    const integrationId = "demo-integration-shifts";
    const cacheKey = getIntegrationCacheKey("calendar", integrationId);
    const userId = "demo-user-john";
    const events = store.value.integrationCalendarEvents[integrationId] ?? [];
    expect(events.some(event => event.users?.some(user => user.id === userId))).toBe(true);

    setNuxtData(cacheKey, events.map(event => ({
      ...event,
      users: event.users?.map(user =>
        user.id === userId
          ? { ...user, avatar: "stale-avatar.png" }
          : user,
      ),
    })));

    const updated = handleDemoApiRequest({
      method: "PUT",
      url: `/api/users/${userId}`,
      body: { avatar: "fresh-avatar.png" },
    });
    expect(updated.status).toBe(200);

    const cachedAfterUpdate = useNuxtApp().payload.data[cacheKey] as {
      users?: { id: string; avatar: string | null }[]
    }[];
    const updatedSnapshots = cachedAfterUpdate
      .flatMap(event => event.users ?? [])
      .filter(user => user.id === userId);
    expect(updatedSnapshots.length).toBeGreaterThan(0);
    expect(updatedSnapshots.every(user => user.avatar === "fresh-avatar.png")).toBe(true);
    expect(
      store.value.integrationCalendarEvents[integrationId]
        ?.flatMap(event => event.users ?? [])
        .filter(user => user.id === userId)
        .every(user => user.avatar === "fresh-avatar.png"),
    ).toBe(true);

    const deleted = handleDemoApiRequest({
      method: "DELETE",
      url: `/api/users/${userId}`,
    });
    expect(deleted.status).toBe(200);

    const cachedAfterDelete = useNuxtApp().payload.data[cacheKey] as {
      users?: { id: string }[]
    }[];
    expect(
      cachedAfterDelete.every(event => !(event.users ?? []).some(user => user.id === userId)),
    ).toBe(true);
  });

  it("returns seeded Day cycle slots for rotation GET", () => {
    const result = handleDemoApiRequest({
      method: "GET",
      url: "/api/integrations/demo-integration-shifts/shifts/rotations/demo-rotation-1",
    });
    expect(result.status).toBe(200);
    const slots = (result.body as { slots: { id: string }[] }).slots;
    expect(slots.map(slot => slot.id)).toEqual([
      "demo-slot-day-1",
      "demo-slot-day-3",
    ]);
  });

  it("rebuilds and publishes shift calendar events after assignment delete and schedule changes", () => {
    const store = ensureDemoStore();
    const integrationId = "demo-integration-shifts";
    const cacheKey = getIntegrationCacheKey("calendar", integrationId);
    const assignmentId = "demo-assignment-1";

    setNuxtData(cacheKey, store.value.integrationCalendarEvents[integrationId] ?? []);
    expect(
      (useNuxtApp().payload.data[cacheKey] as { id: string }[])
        .some(event => event.id.startsWith(`shift-${assignmentId}-`)),
    ).toBe(true);

    const deleted = handleDemoApiRequest({
      method: "DELETE",
      url: `/api/integrations/${integrationId}/shifts/assignments/${assignmentId}`,
    });
    expect(deleted.status).toBe(200);

    const cachedAfterDelete = useNuxtApp().payload.data[cacheKey] as { id: string }[];
    expect(cachedAfterDelete.every(event => !event.id.startsWith(`shift-${assignmentId}-`))).toBe(true);
    expect(
      (store.value.integrationCalendarEvents[integrationId] ?? [])
        .every(event => !String(event.id).startsWith(`shift-${assignmentId}-`)),
    ).toBe(true);

    const trigger = handleDemoApiRequest({
      method: "POST",
      url: "/api/sync/trigger",
      body: { integrationId },
    });
    expect(trigger.status).toBe(200);
    expect(trigger.body).toMatchObject({ success: true });
    expect(useNuxtApp().payload.data[cacheKey]).toEqual(
      store.value.integrationCalendarEvents[integrationId],
    );

    const created = handleDemoApiRequest({
      method: "POST",
      url: `/api/integrations/${integrationId}/shifts/rotations`,
      body: {
        name: "Night cycle",
        cycleDays: 7,
        color: "#6366f1",
        slots: [
          {
            dayIndex: 0,
            startTime: "22:00",
            endTime: "06:00",
            label: "Night shift",
            order: 0,
          },
        ],
        assignment: {
          userId: "demo-user-jane",
          startDate: "2026-12-10T00:00:00.000Z",
          endDate: null,
        },
      },
    });
    expect(created.status).toBe(200);
    const rotationId = (created.body as { id: string }).id;
    const newAssignmentId = store.value.shiftsAssignments[integrationId]
      ?.find(assignment => assignment.shiftRotationId === rotationId)
      ?.id;
    expect(newAssignmentId).toBeTruthy();

    const cachedAfterCreate = useNuxtApp().payload.data[cacheKey] as { id: string; title: string }[];
    expect(
      cachedAfterCreate.some(event =>
        event.id.startsWith(`shift-${newAssignmentId}-`) && event.title === "Night shift",
      ),
    ).toBe(true);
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
