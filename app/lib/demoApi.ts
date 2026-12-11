import type { DemoStore } from "~/lib/demo";
import type { CalendarEvent, ICalEvent } from "~/types/calendar";
import type {
  Integration,
  ShoppingListItem,
  ShoppingListWithOrder,
  TodoColumn,
  TodoWithUser,
  User,
} from "~/types/database";
import type { ShiftAssignmentItem, ShiftRotationItem } from "~/types/integrations";

import {
  createDemoId,
  createDemoSeed,
  ensureDemoStore,
  nextOrder,
  resolveEmbeddedUsers,
} from "~/lib/demo";
import { getBaseCalendarEventId } from "~/types/calendar";

import { calculateNextDueDate } from "../../server/utils/rrule";
import { sanitizeIntegration } from "../../server/utils/sanitizeIntegration";

export type DemoApiRequest = {
  method: string;
  url: string;
  body?: unknown;
  headers?: HeadersInit;
};

export type DemoApiResult = {
  status: number;
  body: unknown;
};

type DemoRecord = Record<string, unknown>;

type DemoShiftSlot = {
  id: string;
  dayIndex: number;
  startTime: string;
  endTime: string;
  label: string | null;
  color: string | null;
  order: number;
};

type DemoShiftRotation = ShiftRotationItem & {
  slots?: DemoShiftSlot[];
};

function cloneValue<T>(value: T): T {
  try {
    return structuredClone(value);
  }
  catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

function ensureState() {
  const store = ensureDemoStore();
  if (!store.value) {
    store.value = createDemoSeed();
  }
  return store.value;
}

function nowIso() {
  return new Date().toISOString();
}

function getBaseUrl() {
  try {
    return useRuntimeConfig().app.baseURL || "/";
  }
  catch {
    return "/";
  }
}

function normalizeBaseUrl(baseURL: string) {
  if (!baseURL || baseURL === "/") {
    return "/";
  }
  let normalized = baseURL.startsWith("/") ? baseURL : `/${baseURL}`;
  if (!normalized.endsWith("/")) {
    normalized = `${normalized}/`;
  }
  return normalized;
}

function stripBaseUrl(pathname: string, baseURL: string) {
  const normalizedBase = normalizeBaseUrl(baseURL);
  if (normalizedBase === "/") {
    return pathname || "/";
  }
  const withoutTrailingSlash = normalizedBase.slice(0, -1);
  if (pathname === withoutTrailingSlash || pathname === normalizedBase) {
    return "/";
  }
  if (pathname.startsWith(normalizedBase)) {
    const next = pathname.slice(normalizedBase.length - 1);
    return next.startsWith("/") ? next : `/${next}`;
  }
  return pathname || "/";
}

function normalizeApiPath(url: string, baseURL = getBaseUrl()) {
  const { pathname } = new URL(url, "http://local");
  const stripped = stripBaseUrl(pathname, baseURL);
  return stripped || "/";
}

export function isDemoApiUrl(url: string, baseURL?: string): boolean {
  return normalizeApiPath(url, baseURL ?? getBaseUrl()).startsWith("/api/");
}

function asRecord(value: unknown): DemoRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as DemoRecord;
}

function asArray(value: unknown) {
  return Array.isArray(value) ? value : [];
}

function hasKey(record: DemoRecord, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function asOptionalString(value: unknown) {
  return typeof value === "string" ? value : null;
}

function asTrimmedStringOrNull(value: unknown) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed || null;
}

function asBoolean(value: unknown) {
  return typeof value === "boolean" ? value : null;
}

function asNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toIsoString(value: unknown) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const date = new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toDate(value: unknown) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : date;
}

function compareOrder(a: { order?: number | null }, b: { order?: number | null }) {
  return (a.order ?? 0) - (b.order ?? 0);
}

function compareTodo(a: TodoWithUser, b: TodoWithUser) {
  if (a.todoColumnId !== b.todoColumnId) {
    return (a.todoColumnId ?? "").localeCompare(b.todoColumnId ?? "");
  }
  if (Boolean(a.completed) !== Boolean(b.completed)) {
    return Number(Boolean(a.completed)) - Number(Boolean(b.completed));
  }
  return compareOrder(a, b);
}

function compareDateAsc(a: { start?: unknown }, b: { start?: unknown }) {
  return new Date(String(a.start)).getTime() - new Date(String(b.start)).getTime();
}

function compareDateDesc(a: { createdAt?: unknown }, b: { createdAt?: unknown }) {
  return new Date(String(b.createdAt)).getTime() - new Date(String(a.createdAt)).getTime();
}

function json(status: number, body: unknown): DemoApiResult {
  return {
    status,
    body: body === null ? null : cloneValue(body),
  };
}

function ok(body: unknown) {
  return json(200, body);
}

function badRequest(message: string) {
  return json(400, { message });
}

function integrationsReadonly() {
  return badRequest("Integrations can't be changed in the demo.");
}

function notFound() {
  return json(404, { message: "Not found" });
}

function getUser(state: DemoStore, userId: string) {
  return state.users.find(user => user.id === userId) ?? null;
}

function getTodoColumn(state: DemoStore, columnId: string) {
  return state.todoColumns.find(column => column.id === columnId) ?? null;
}

function getTodo(state: DemoStore, todoId: string) {
  return state.todos.find(todo => todo.id === todoId) ?? null;
}

function getShoppingList(state: DemoStore, listId: string) {
  return state.shoppingLists.find(list => list.id === listId) ?? null;
}

function getShoppingListItem(state: DemoStore, itemId: string) {
  for (const list of state.shoppingLists) {
    const item = list.items.find(entry => entry.id === itemId) as ShoppingListItem | undefined;
    if (item) {
      return { list, item };
    }
  }
  return null;
}

function getShiftRotations(state: DemoStore, integrationId: string) {
  return ((state.shiftsRotations[integrationId] ?? []) as unknown as DemoShiftRotation[]);
}

function setShiftRotations(
  state: DemoStore,
  integrationId: string,
  rotations: DemoShiftRotation[],
) {
  state.shiftsRotations[integrationId] = rotations as unknown as ShiftRotationItem[];
}

function getShiftAssignments(state: DemoStore, integrationId: string) {
  return state.shiftsAssignments[integrationId] ?? [];
}

function setShiftAssignments(
  state: DemoStore,
  integrationId: string,
  assignments: ShiftAssignmentItem[],
) {
  state.shiftsAssignments[integrationId] = assignments;
}

function toTodoColumnUser(user: User | null) {
  if (!user) {
    return null;
  }
  return {
    id: user.id,
    name: user.name,
    avatar: user.avatar ?? null,
  };
}

function toUserSnapshot(user: User | null) {
  if (!user) {
    return null;
  }
  return {
    id: user.id,
    name: user.name,
    avatar: user.avatar ?? null,
    color: user.color ?? null,
  };
}

function toTodoColumnSelect(column: TodoColumn, state: DemoStore) {
  const user = column.userId ? getUser(state, column.userId) : null;
  return {
    id: column.id,
    name: user?.name ?? column.name,
    order: column.order,
    isDefault: column.isDefault,
    user: toTodoColumnUser(user),
  };
}

function withoutTodoColumn(todo: TodoWithUser) {
  const { todoColumn: _todoColumn, ...plainTodo } = todo;
  return plainTodo;
}

function buildTodoColumns(state: DemoStore) {
  const sortedTodos = [...state.todos].sort(compareOrder);
  return state.todoColumns.map((column) => {
    const user = column.userId ? getUser(state, column.userId) : null;
    const todos = sortedTodos
      .filter(todo => todo.todoColumnId === column.id)
      .map(withoutTodoColumn);
    return {
      ...column,
      name: user?.name ?? column.name,
      user: toTodoColumnUser(user),
      todos,
      _count: { todos: todos.length },
    };
  });
}

function buildUserTodoColumn(column: TodoColumn | null, state: DemoStore) {
  if (!column) {
    return null;
  }
  const current = buildTodoColumns(state).find(entry => entry.id === column.id);
  if (!current) {
    return null;
  }
  const { todos, user, ...rest } = current;
  return rest;
}

function toResolvedEventUsers(
  users: CalendarEvent["users"],
  usersById: Map<string, User>,
) {
  const resolved = resolveEmbeddedUsers(users, usersById);
  return resolved?.map(user => ({
    id: user.id,
    name: user.name,
    avatar: user.avatar ?? null,
    color: user.color ?? null,
  }));
}

function shiftRotationSummary(rotation: DemoShiftRotation | null) {
  if (!rotation) {
    return null;
  }
  return {
    id: rotation.id,
    name: rotation.name,
    cycleDays: rotation.cycleDays,
    color: rotation.color ?? null,
  };
}

function shiftRotationResponse(
  state: DemoStore,
  integrationId: string,
  rotation: DemoShiftRotation,
  includeSlots = false,
  includeAssignments = false,
) {
  const assignments = getShiftAssignments(state, integrationId)
    .filter(assignment => assignment.shiftRotationId === rotation.id);
  const base = {
    ...rotation,
    _count: {
      slots: rotation.slots?.length ?? rotation._count?.slots ?? 0,
      assignments: assignments.length,
    },
  };
  return {
    ...base,
    ...(includeSlots ? { slots: [...(rotation.slots ?? [])].sort(compareOrder) } : {}),
    ...(includeAssignments ? { assignments: assignments.map(assignment => shiftAssignmentResponse(state, integrationId, assignment)) } : {}),
  };
}

function shiftAssignmentResponse(
  state: DemoStore,
  integrationId: string,
  assignment: ShiftAssignmentItem,
) {
  const user = assignment.userId ? getUser(state, assignment.userId) : null;
  const rotation = getShiftRotations(state, integrationId)
    .find(entry => entry.id === assignment.shiftRotationId) ?? null;
  return {
    ...assignment,
    user: toUserSnapshot(user),
    shiftRotation: shiftRotationSummary(rotation) ?? assignment.shiftRotation,
  };
}

function syncState(state: DemoStore) {
  const usersById = new Map(state.users.map(user => [user.id, user]));
  const todoColumns = buildTodoColumns(state);
  state.todoColumns = todoColumns as unknown as TodoColumn[];
  const columnsById = new Map(state.todoColumns.map(column => [column.id, column]));
  state.todos = state.todos.map((todo) => {
    const column = todo.todoColumnId ? columnsById.get(todo.todoColumnId) : undefined;
    if (!column) {
      return todo;
    }
    return {
      ...todo,
      todoColumn: toTodoColumnSelect(column, state),
    };
  }) as TodoWithUser[];
  state.shoppingLists = state.shoppingLists.map((list) => {
    const items = [...list.items].sort((a, b) => {
      const orderDiff = compareOrder(a, b);
      if (orderDiff !== 0) {
        return orderDiff;
      }
      return Number(Boolean(a.checked)) - Number(Boolean(b.checked));
    });
    return {
      ...list,
      items,
      _count: { items: items.length },
    };
  }) as ShoppingListWithOrder[];
  state.calendarEvents = state.calendarEvents.map(event => ({
    ...event,
    users: toResolvedEventUsers(event.users, usersById),
  })) as CalendarEvent[];
  state.integrationCalendarEvents = Object.fromEntries(
    Object.entries(state.integrationCalendarEvents).map(([integrationId, events]) => [
      integrationId,
      events.map(event => ({
        ...event,
        users: toResolvedEventUsers(event.users, usersById),
      })),
    ]),
  );
  state.shiftsRotations = Object.fromEntries(
    Object.entries(state.shiftsRotations).map(([integrationId, rawRotations]) => {
      const rotations = rawRotations as unknown as DemoShiftRotation[];
      return [
        integrationId,
        rotations.map(rotation => shiftRotationResponse(state, integrationId, rotation) as unknown as ShiftRotationItem),
      ];
    }),
  );
  state.shiftsAssignments = Object.fromEntries(
    Object.entries(state.shiftsAssignments).map(([integrationId, assignments]) => [
      integrationId,
      assignments.map(assignment => shiftAssignmentResponse(state, integrationId, assignment)),
    ]),
  );
}

function findRecurringSeriesStart(state: DemoStore, recurringGroupId: string) {
  return state.todos
    .filter(todo => todo.recurringGroupId === recurringGroupId && todo.dueDate)
    .sort((a, b) => new Date(String(a.createdAt)).getTime() - new Date(String(b.createdAt)).getTime())[0] ?? null;
}

function filterEventsByRange(
  events: CalendarEvent[],
  start: string | null,
  end: string | null,
) {
  const startDate = toDate(start);
  const endDate = toDate(end);
  if (!startDate && !endDate) {
    return events;
  }
  return events.filter((event) => {
    const eventStart = new Date(String(event.start));
    const eventEnd = new Date(String(event.end));
    if (startDate && eventEnd < startDate) {
      return false;
    }
    if (endDate && eventStart > endDate) {
      return false;
    }
    return true;
  });
}

function removeUserFromSettings(settings: unknown, userId: string) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    return settings ?? null;
  }
  const next = { ...(settings as DemoRecord) };
  const strip = (entry: DemoRecord) => {
    const current = entry.user;
    if (!Array.isArray(current) || !current.includes(userId)) {
      return entry;
    }
    const user = current.filter(value => value !== userId);
    return {
      ...entry,
      user,
      ...(user.length === 0 ? { useUserColors: false } : {}),
    };
  };
  const topLevel = strip(next);
  if (Array.isArray(topLevel.calendars)) {
    topLevel.calendars = topLevel.calendars.map((calendar) => {
      if (!calendar || typeof calendar !== "object" || Array.isArray(calendar)) {
        return calendar;
      }
      return strip(calendar as DemoRecord);
    });
  }
  return topLevel;
}

function removeUserReferences(state: DemoStore, userId: string) {
  state.calendarEvents = state.calendarEvents.map(event => ({
    ...event,
    users: event.users?.filter(user => user.id !== userId),
  })) as CalendarEvent[];
  state.integrationCalendarEvents = Object.fromEntries(
    Object.entries(state.integrationCalendarEvents).map(([integrationId, events]) => [
      integrationId,
      events.map(event => ({
        ...event,
        users: event.users?.filter(user => user.id !== userId),
      })),
    ]),
  );
  state.shiftsAssignments = Object.fromEntries(
    Object.entries(state.shiftsAssignments).map(([integrationId, assignments]) => [
      integrationId,
      assignments.map((assignment) => {
        if (assignment.userId !== userId) {
          return assignment;
        }
        return {
          ...assignment,
          userId: null,
          user: null,
        };
      }),
    ]),
  );
  state.integrations = state.integrations.map(integration => ({
    ...integration,
    settings: removeUserFromSettings(integration.settings, userId),
  })) as Integration[];
}

function toIcalProxyEvent(event: CalendarEvent) {
  const icalEvent = event.ical_event;
  const dtstart = icalEvent?.dtstart ?? toIsoString(event.start) ?? "";
  const dtend = icalEvent?.dtend ?? toIsoString(event.end) ?? dtstart;
  return {
    ...event,
    uid: icalEvent?.uid ?? event.id,
    summary: icalEvent?.summary ?? event.title,
    description: icalEvent?.description ?? event.description,
    location: icalEvent?.location ?? event.location,
    dtstart,
    dtend,
    rrule: icalEvent?.rrule,
  };
}

function getIntegration(state: DemoStore, integrationId: string) {
  return state.integrations.find(integration => integration.id === integrationId) ?? null;
}

function isShiftIntegration(integration: Integration | null) {
  return Boolean(integration && integration.service === "shifts" && integration.types.includes("calendar"));
}

function isIcalIntegration(integration: Integration | null) {
  return Boolean(integration && integration.service === "iCal" && integration.types.includes("calendar"));
}

export function handleDemoApiRequest(request: DemoApiRequest): DemoApiResult {
  const state = ensureState();
  const method = request.method.toUpperCase();
  const url = new URL(request.url, "http://local");
  const path = normalizeApiPath(request.url);
  const body = asRecord(request.body);

  if (!path.startsWith("/api/")) {
    return notFound();
  }

  syncState(state);

  if (method === "POST" && (path === "/api/sync/register" || path === "/api/sync/trigger")) {
    return ok({ success: true });
  }

  if (method === "GET" && path === "/api/integrations/iCal") {
    const integrationId = url.searchParams.get("integrationId");
    if (!integrationId) {
      return badRequest("integrationId is required");
    }
    if (integrationId === "temp" || integrationId.startsWith("temp-")) {
      return ok({ events: [] });
    }
    const integration = getIntegration(state, integrationId);
    if (!isIcalIntegration(integration)) {
      return notFound();
    }
    const events = state.integrationCalendarEvents[integrationId] ?? [];
    return ok({ events: events.map(toIcalProxyEvent) });
  }

  if (method === "GET" && path === "/api/integrations/shifts") {
    const integrationId = url.searchParams.get("integrationId");
    if (!integrationId) {
      return badRequest("integrationId is required");
    }
    const integration = getIntegration(state, integrationId);
    if (!isShiftIntegration(integration)) {
      return notFound();
    }
    return ok({ events: state.integrationCalendarEvents[integrationId] ?? [] });
  }

  if (path === "/api/integrations/mealie/api/users/self") {
    return ok({ id: "demo-mealie-user", username: "demo" });
  }

  if (path.startsWith("/api/integrations/mealie/")) {
    if (method === "GET") {
      return ok({ items: [], total: 0, page: 1, per_page: 0 });
    }
    return ok({ success: true });
  }

  const shiftRotationMatch = path.match(/^\/api\/integrations\/([^/]+)\/shifts\/rotations\/([^/]+)$/);
  if (shiftRotationMatch) {
    const integrationId = decodeURIComponent(shiftRotationMatch[1] || "");
    const rotationId = decodeURIComponent(shiftRotationMatch[2] || "");
    const integration = getIntegration(state, integrationId);
    if (!isShiftIntegration(integration)) {
      return notFound();
    }
    const rotations = getShiftRotations(state, integrationId);
    const rotation = rotations.find(entry => entry.id === rotationId) ?? null;
    if (!rotation) {
      return notFound();
    }
    if (method === "GET") {
      return ok(shiftRotationResponse(state, integrationId, rotation, true));
    }
    if (method === "PUT") {
      if (hasKey(body, "name")) {
        const name = asTrimmedStringOrNull(body.name);
        if (name) {
          rotation.name = name;
        }
      }
      if (hasKey(body, "cycleDays")) {
        const cycleDays = asNumber(body.cycleDays);
        if (cycleDays !== null && Number.isInteger(cycleDays) && cycleDays > 0) {
          rotation.cycleDays = cycleDays;
        }
      }
      if (hasKey(body, "color")) {
        rotation.color = asOptionalString(body.color);
      }
      if (hasKey(body, "order")) {
        const order = asNumber(body.order);
        if (order !== null) {
          rotation.order = order;
        }
      }
      const assignmentInput = hasKey(body, "assignment") ? asRecord(body.assignment) : null;
      if (assignmentInput) {
        const assignmentId = asString(assignmentInput.id);
        const assignments = getShiftAssignments(state, integrationId);
        const assignment = assignments.find(entry => entry.id === assignmentId && entry.shiftRotationId === rotationId) ?? null;
        if (!assignment) {
          return notFound();
        }
        if (hasKey(assignmentInput, "userId")) {
          assignment.userId = asTrimmedStringOrNull(assignmentInput.userId);
        }
        if (hasKey(assignmentInput, "startDate")) {
          assignment.startDate = toIsoString(assignmentInput.startDate) ?? assignment.startDate;
        }
        if (hasKey(assignmentInput, "endDate")) {
          assignment.endDate = toIsoString(assignmentInput.endDate);
        }
      }
      const slotInputs = hasKey(body, "slots") ? asArray(body.slots) : [];
      if (slotInputs.length > 0) {
        const slots = rotation.slots ?? [];
        for (const slotInput of slotInputs) {
          const slotData = asRecord(slotInput);
          const slotId = asString(slotData.id);
          const slot = slots.find(entry => entry.id === slotId) ?? null;
          if (!slot) {
            return notFound();
          }
          if (hasKey(slotData, "dayIndex")) {
            const dayIndex = asNumber(slotData.dayIndex);
            if (dayIndex !== null) {
              slot.dayIndex = dayIndex;
            }
          }
          if (hasKey(slotData, "startTime")) {
            const startTime = asTrimmedStringOrNull(slotData.startTime);
            if (startTime) {
              slot.startTime = startTime;
            }
          }
          if (hasKey(slotData, "endTime")) {
            const endTime = asTrimmedStringOrNull(slotData.endTime);
            if (endTime) {
              slot.endTime = endTime;
            }
          }
          if (hasKey(slotData, "label")) {
            slot.label = asTrimmedStringOrNull(slotData.label);
          }
          if (hasKey(slotData, "color")) {
            slot.color = asOptionalString(slotData.color);
          }
          if (hasKey(slotData, "order")) {
            const order = asNumber(slotData.order);
            if (order !== null) {
              slot.order = order;
            }
          }
        }
        rotation.slots = [...slots].sort(compareOrder);
      }
      syncState(state);
      return ok(shiftRotationResponse(state, integrationId, rotation, true, true));
    }
    return notFound();
  }

  const shiftRotationsMatch = path.match(/^\/api\/integrations\/([^/]+)\/shifts\/rotations$/);
  if (shiftRotationsMatch) {
    const integrationId = decodeURIComponent(shiftRotationsMatch[1] || "");
    const integration = getIntegration(state, integrationId);
    if (!isShiftIntegration(integration)) {
      return notFound();
    }
    if (method === "GET") {
      const rotations = getShiftRotations(state, integrationId)
        .map(rotation => shiftRotationResponse(state, integrationId, rotation))
        .sort(compareOrder);
      return ok(rotations);
    }
    if (method === "POST") {
      const name = asTrimmedStringOrNull(body.name);
      const cycleDays = asNumber(body.cycleDays);
      if (!name) {
        return badRequest("name is required");
      }
      if (cycleDays === null || !Number.isInteger(cycleDays) || cycleDays < 1) {
        return badRequest("cycleDays must be a positive integer");
      }
      const slotInputs = asArray(body.slots);
      const slots = slotInputs.map((slotInput, index) => {
        const slot = asRecord(slotInput);
        return {
          id: createDemoId("demo-slot"),
          dayIndex: asNumber(slot.dayIndex) ?? 0,
          startTime: asTrimmedStringOrNull(slot.startTime) ?? "09:00",
          endTime: asTrimmedStringOrNull(slot.endTime) ?? "17:00",
          label: asTrimmedStringOrNull(slot.label),
          color: asOptionalString(slot.color),
          order: asNumber(slot.order) ?? index,
        };
      });
      const rotation = {
        id: createDemoId("demo-rotation"),
        name,
        cycleDays,
        color: asOptionalString(body.color),
        order: asNumber(body.order) ?? nextOrder(getShiftRotations(state, integrationId)),
        slots,
        _count: {
          slots: slots.length,
          assignments: 0,
        },
      } as DemoShiftRotation;
      const assignmentInput = hasKey(body, "assignment") ? asRecord(body.assignment) : null;
      const assignments = [...getShiftAssignments(state, integrationId)];
      if (assignmentInput && hasKey(assignmentInput, "startDate")) {
        const assignment = {
          id: createDemoId("demo-assignment"),
          userId: asTrimmedStringOrNull(assignmentInput.userId),
          shiftRotationId: rotation.id,
          startDate: toIsoString(assignmentInput.startDate) ?? nowIso(),
          endDate: toIsoString(assignmentInput.endDate),
          user: null,
          shiftRotation: shiftRotationSummary(rotation),
        } as ShiftAssignmentItem;
        assignments.push(assignment);
        setShiftAssignments(state, integrationId, assignments);
      }
      setShiftRotations(state, integrationId, [...getShiftRotations(state, integrationId), rotation]);
      syncState(state);
      const created = getShiftRotations(state, integrationId).find(entry => entry.id === rotation.id) ?? rotation;
      return ok(shiftRotationResponse(state, integrationId, created, true, true));
    }
    return notFound();
  }

  const shiftAssignmentMatch = path.match(/^\/api\/integrations\/([^/]+)\/shifts\/assignments\/([^/]+)$/);
  if (shiftAssignmentMatch) {
    const integrationId = decodeURIComponent(shiftAssignmentMatch[1] || "");
    const assignmentId = decodeURIComponent(shiftAssignmentMatch[2] || "");
    const integration = getIntegration(state, integrationId);
    if (!isShiftIntegration(integration)) {
      return notFound();
    }
    if (method === "DELETE") {
      const assignments = getShiftAssignments(state, integrationId);
      const assignment = assignments.find(entry => entry.id === assignmentId) ?? null;
      if (!assignment) {
        return notFound();
      }
      setShiftAssignments(
        state,
        integrationId,
        assignments.filter(entry => entry.id !== assignmentId),
      );
      const remaining = getShiftAssignments(state, integrationId)
        .filter(entry => entry.shiftRotationId === assignment.shiftRotationId);
      if (remaining.length === 0) {
        setShiftRotations(
          state,
          integrationId,
          getShiftRotations(state, integrationId)
            .filter(entry => entry.id !== assignment.shiftRotationId),
        );
      }
      syncState(state);
      return ok({ ok: true });
    }
    return notFound();
  }

  const shiftAssignmentsMatch = path.match(/^\/api\/integrations\/([^/]+)\/shifts\/assignments$/);
  if (shiftAssignmentsMatch) {
    const integrationId = decodeURIComponent(shiftAssignmentsMatch[1] || "");
    const integration = getIntegration(state, integrationId);
    if (!isShiftIntegration(integration)) {
      return notFound();
    }
    if (method === "GET") {
      const assignments = getShiftAssignments(state, integrationId)
        .map(assignment => shiftAssignmentResponse(state, integrationId, assignment))
        .sort((a, b) => {
          const dateDiff = String(a.startDate).localeCompare(String(b.startDate));
          if (dateDiff !== 0) {
            return dateDiff;
          }
          return a.id.localeCompare(b.id);
        });
      return ok(assignments);
    }
    return notFound();
  }

  if (path === "/api/integrations") {
    if (method === "GET") {
      return ok(
        [...state.integrations]
          .sort(compareDateDesc)
          .map(integration => sanitizeIntegration(integration as never)),
      );
    }
    if (method === "POST") {
      return integrationsReadonly();
    }
    return notFound();
  }

  const integrationMatch = path.match(/^\/api\/integrations\/([^/]+)$/);
  if (integrationMatch) {
    const integrationId = decodeURIComponent(integrationMatch[1] || "");
    const integration = getIntegration(state, integrationId);
    if (!integration) {
      return notFound();
    }
    if (method === "PUT" || method === "DELETE") {
      return integrationsReadonly();
    }
    return notFound();
  }

  if (path === "/api/users") {
    if (method === "GET") {
      const todoColumns = buildTodoColumns(state);
      return ok(
        [...state.users]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((user) => {
            const column = todoColumns.find(entry => entry.userId === user.id) ?? null;
            return {
              ...user,
              todoColumn: buildUserTodoColumn(column as TodoColumn | null, state),
            };
          }),
      );
    }
    if (method === "POST") {
      const name = asTrimmedStringOrNull(body.name);
      if (!name) {
        return badRequest("name is required");
      }
      const timestamp = nowIso();
      const user = {
        id: createDemoId("demo-user"),
        name,
        email: asTrimmedStringOrNull(body.email),
        avatar: asOptionalString(body.avatar),
        color: asOptionalString(body.color),
        todoOrder: asNumber(body.todoOrder) ?? state.users.length,
        createdAt: timestamp,
        updatedAt: timestamp,
      } as unknown as User;
      const column = {
        id: createDemoId("demo-column"),
        name,
        order: nextOrder(state.todoColumns),
        isDefault: true,
        userId: user.id,
        user: toTodoColumnUser(user),
        todos: [],
        _count: { todos: 0 },
        createdAt: timestamp,
        updatedAt: timestamp,
      } as unknown as TodoColumn;
      state.users.push(user);
      state.todoColumns.push(column);
      syncState(state);
      return ok(getUser(state, user.id) ?? user);
    }
    return notFound();
  }

  const userMatch = path.match(/^\/api\/users\/([^/]+)$/);
  if (userMatch) {
    const userId = decodeURIComponent(userMatch[1] || "");
    const user = getUser(state, userId);
    if (!user) {
      return notFound();
    }
    if (method === "PUT") {
      if (hasKey(body, "name")) {
        const name = asTrimmedStringOrNull(body.name);
        if (name) {
          user.name = name;
        }
      }
      if (hasKey(body, "email")) {
        user.email = asTrimmedStringOrNull(body.email) as never;
      }
      if (hasKey(body, "avatar")) {
        user.avatar = asOptionalString(body.avatar);
      }
      if (hasKey(body, "color")) {
        user.color = asOptionalString(body.color);
      }
      if (hasKey(body, "todoOrder")) {
        const todoOrder = asNumber(body.todoOrder);
        if (todoOrder !== null) {
          user.todoOrder = todoOrder as never;
        }
      }
      user.updatedAt = nowIso() as never;
      for (const column of state.todoColumns) {
        if (column.userId === user.id) {
          column.name = user.name;
          column.updatedAt = nowIso();
        }
      }
      syncState(state);
      return ok(getUser(state, user.id) ?? user);
    }
    if (method === "DELETE") {
      const userColumnIds = state.todoColumns
        .filter(column => column.userId === userId)
        .map(column => column.id);
      state.todos = state.todos.filter(todo =>
        todo.todoColumnId != null && !userColumnIds.includes(todo.todoColumnId),
      );
      state.todoColumns = state.todoColumns.filter(column => column.userId !== userId);
      state.users = state.users.filter(entry => entry.id !== userId);
      removeUserReferences(state, userId);
      syncState(state);
      return ok({ success: true });
    }
    return notFound();
  }

  if (path === "/api/todo-columns/reorder" && method === "PUT") {
    const reorders = Array.isArray(request.body)
      ? request.body
      : asArray(body.reorders);
    for (const reorderInput of reorders) {
      const reorder = asRecord(reorderInput);
      const column = getTodoColumn(state, asString(reorder.id));
      const order = asNumber(reorder.order);
      if (column && order !== null) {
        column.order = order;
      }
    }
    syncState(state);
    return ok([...state.todoColumns].sort(compareOrder));
  }

  if (path === "/api/todo-columns" && method === "GET") {
    syncState(state);
    return ok([...state.todoColumns].sort(compareOrder));
  }

  if (path === "/api/todo-columns" && method === "POST") {
    const name = asTrimmedStringOrNull(body.name);
    if (!name) {
      return badRequest("name is required");
    }
    const userId = asTrimmedStringOrNull(body.userId);
    if (userId && !getUser(state, userId)) {
      return notFound();
    }
    const timestamp = nowIso();
    const column = {
      id: createDemoId("demo-column"),
      name,
      order: nextOrder(state.todoColumns),
      isDefault: asBoolean(body.isDefault) ?? false,
      userId,
      user: userId ? toTodoColumnUser(getUser(state, userId)) : null,
      todos: [],
      _count: { todos: 0 },
      createdAt: timestamp,
      updatedAt: timestamp,
    } as unknown as TodoColumn;
    state.todoColumns.push(column);
    syncState(state);
    return ok(getTodoColumn(state, column.id) ?? column);
  }

  const clearCompletedMatch = path.match(/^\/api\/todo-columns\/([^/]+)\/todos\/clear-completed$/);
  if (clearCompletedMatch && method === "POST") {
    const columnId = decodeURIComponent(clearCompletedMatch[1] || "");
    const column = getTodoColumn(state, columnId);
    if (!column) {
      return notFound();
    }
    if (hasKey(body, "action") && body.action !== "delete") {
      return badRequest("Invalid action");
    }
    state.todos = state.todos.filter(todo => !(todo.todoColumnId === columnId && todo.completed));
    syncState(state);
    return ok({ success: true });
  }

  const todoColumnMatch = path.match(/^\/api\/todo-columns\/([^/]+)$/);
  if (todoColumnMatch) {
    const columnId = decodeURIComponent(todoColumnMatch[1] || "");
    const column = getTodoColumn(state, columnId);
    if (!column) {
      return notFound();
    }
    if (method === "PUT") {
      const name = asTrimmedStringOrNull(body.name);
      if (name) {
        column.name = name;
      }
      column.updatedAt = nowIso() as never;
      syncState(state);
      return ok(getTodoColumn(state, columnId) ?? column);
    }
    if (method === "DELETE") {
      if (column.userId) {
        return badRequest("Cannot delete user columns");
      }
      state.todos = state.todos.filter(todo => todo.todoColumnId !== columnId);
      state.todoColumns = state.todoColumns.filter(entry => entry.id !== columnId);
      syncState(state);
      return ok({ success: true });
    }
    return notFound();
  }

  if (path === "/api/todos" && method === "GET") {
    const todoColumnId = url.searchParams.get("todoColumnId");
    const todos = [...state.todos]
      .filter(todo => !todoColumnId || todo.todoColumnId === todoColumnId)
      .sort(compareTodo);
    return ok(todos);
  }

  if (path === "/api/todos" && method === "POST") {
    const title = asTrimmedStringOrNull(body.title);
    const todoColumnId = asTrimmedStringOrNull(body.todoColumnId);
    if (!title) {
      return badRequest("title is required");
    }
    if (!todoColumnId) {
      return badRequest("todoColumnId is required");
    }
    const column = getTodoColumn(state, todoColumnId);
    if (!column) {
      return notFound();
    }
    const timestamp = nowIso();
    const rrule = hasKey(body, "rrule") ? cloneValue(body.rrule) : null;
    let dueDate = toIsoString(body.dueDate);
    let recurringGroupId: string | null = null;
    if (rrule) {
      recurringGroupId = createDemoId("demo-recurring");
      if (!dueDate) {
        const referenceDate = toDate(body.clientDate) ?? new Date();
        referenceDate.setHours(0, 0, 0, 0);
        dueDate = calculateNextDueDate(
          rrule as ICalEvent["rrule"],
          referenceDate,
          null,
          referenceDate,
        )?.toISOString() ?? null;
      }
    }
    const todo = {
      id: createDemoId("demo-todo"),
      title,
      description: asTrimmedStringOrNull(body.description),
      completed: asBoolean(body.completed) ?? false,
      priority: asTrimmedStringOrNull(body.priority) ?? "MEDIUM",
      dueDate,
      order: nextOrder(state.todos.filter(entry => entry.todoColumnId === todoColumnId && !entry.completed)),
      todoColumnId,
      recurringGroupId,
      rrule,
      createdAt: timestamp,
      updatedAt: timestamp,
      todoColumn: toTodoColumnSelect(column, state),
    } as unknown as TodoWithUser;
    state.todos.push(todo);
    syncState(state);
    return ok(getTodo(state, todo.id) ?? todo);
  }

  const todoMatch = path.match(/^\/api\/todos\/([^/]+)$/);
  if (todoMatch) {
    const todoId = decodeURIComponent(todoMatch[1] || "");
    const todo = getTodo(state, todoId);
    if (!todo) {
      return notFound();
    }
    if (method === "PUT") {
      const wasCompleted = Boolean(todo.completed);
      const currentRrule = todo.rrule as ICalEvent["rrule"] | null;
      const nextRrule = hasKey(body, "rrule")
        ? (cloneValue(body.rrule) as ICalEvent["rrule"] | null)
        : currentRrule;
      const nextRecurringGroupId = nextRrule
        ? todo.recurringGroupId || createDemoId("demo-recurring")
        : null;
      if (hasKey(body, "title")) {
        const title = asTrimmedStringOrNull(body.title);
        if (title) {
          todo.title = title;
        }
      }
      if (hasKey(body, "description")) {
        todo.description = asTrimmedStringOrNull(body.description) as never;
      }
      if (hasKey(body, "completed")) {
        const completed = asBoolean(body.completed);
        if (completed !== null) {
          todo.completed = completed as never;
        }
      }
      if (hasKey(body, "priority")) {
        todo.priority = (asTrimmedStringOrNull(body.priority) ?? todo.priority) as never;
      }
      if (hasKey(body, "dueDate")) {
        todo.dueDate = toIsoString(body.dueDate) as never;
      }
      if (hasKey(body, "todoColumnId")) {
        const todoColumnId = asTrimmedStringOrNull(body.todoColumnId);
        if (!todoColumnId) {
          return badRequest("todoColumnId is required");
        }
        if (!getTodoColumn(state, todoColumnId)) {
          return notFound();
        }
        todo.todoColumnId = todoColumnId;
      }
      if (hasKey(body, "order")) {
        const order = asNumber(body.order);
        if (order !== null) {
          todo.order = order as never;
        }
      }
      todo.rrule = nextRrule as never;
      todo.recurringGroupId = nextRecurringGroupId as never;
      todo.updatedAt = nowIso() as never;
      syncState(state);
      if (
        todo.completed
        && !wasCompleted
        && todo.recurringGroupId
        && nextRrule
      ) {
        const firstTodo = findRecurringSeriesStart(state, todo.recurringGroupId);
        if (firstTodo?.dueDate) {
          const originalStart = new Date(String(firstTodo.dueDate));
          originalStart.setHours(0, 0, 0, 0);
          const previousDueDate = todo.dueDate ? new Date(String(todo.dueDate)) : null;
          const referenceDate = toDate(body.clientDate);
          if (referenceDate) {
            referenceDate.setHours(0, 0, 0, 0);
          }
          const nextDueDate = calculateNextDueDate(
            nextRrule,
            originalStart,
            previousDueDate,
            referenceDate,
          );
          if (nextDueDate) {
            const columnId = todo.todoColumnId;
            const column = columnId ? getTodoColumn(state, columnId) : null;
            if (column && columnId) {
              const nextTodo = {
                id: createDemoId("demo-todo"),
                title: todo.title,
                description: todo.description,
                completed: false,
                priority: todo.priority,
                dueDate: nextDueDate.toISOString(),
                order: nextOrder(state.todos.filter(entry => entry.todoColumnId === columnId && !entry.completed)),
                todoColumnId: columnId,
                recurringGroupId: todo.recurringGroupId,
                rrule: cloneValue(nextRrule),
                createdAt: nowIso(),
                updatedAt: nowIso(),
                todoColumn: toTodoColumnSelect(column, state),
              } as unknown as TodoWithUser;
              state.todos.push(nextTodo);
              syncState(state);
            }
          }
        }
      }
      return ok(getTodo(state, todoId) ?? todo);
    }
    if (method === "DELETE") {
      state.todos = state.todos.filter(entry => entry.id !== todoId);
      syncState(state);
      return ok({ success: true });
    }
    return notFound();
  }

  if (path === "/api/shopping-lists" && method === "GET") {
    syncState(state);
    return ok(state.shoppingLists);
  }

  if (path === "/api/shopping-lists" && method === "POST") {
    const name = asTrimmedStringOrNull(body.name);
    if (!name) {
      return badRequest("name is required");
    }
    const timestamp = nowIso();
    const listId = createDemoId("demo-shopping");
    const itemInputs = asArray(body.items);
    const items = itemInputs.map((itemInput, index) => {
      const item = asRecord(itemInput);
      return {
        id: createDemoId("demo-shop-item"),
        name: asTrimmedStringOrNull(item.name) ?? "",
        quantity: asNumber(item.quantity) ?? 1,
        unit: asTrimmedStringOrNull(item.unit),
        checked: asBoolean(item.checked) ?? false,
        notes: asTrimmedStringOrNull(item.notes),
        order: asNumber(item.order) ?? index,
        shoppingListId: listId,
        label: asTrimmedStringOrNull(item.label),
        food: asTrimmedStringOrNull(item.food),
      };
    });
    const list = {
      id: listId,
      name,
      order: nextOrder(state.shoppingLists),
      createdAt: timestamp,
      updatedAt: timestamp,
      items,
      _count: { items: items.length },
    } as unknown as ShoppingListWithOrder;
    state.shoppingLists.unshift(list);
    syncState(state);
    return ok(getShoppingList(state, listId) ?? list);
  }

  if (path === "/api/shopping-lists/reorder" && method === "PUT") {
    const listIds = asArray(body.listIds)
      .filter(id => typeof id === "string");
    if (!listIds.length) {
      return badRequest("listIds array is required");
    }
    const orderMap = new Map(listIds.map((id, index) => [id, index]));
    state.shoppingLists = [...state.shoppingLists]
      .map((list) => {
        const order = orderMap.get(list.id);
        return order === undefined ? list : { ...list, order };
      })
      .sort((a, b) => {
        const aOrder = orderMap.get(a.id);
        const bOrder = orderMap.get(b.id);
        if (aOrder === undefined && bOrder === undefined) {
          return compareOrder(a, b);
        }
        if (aOrder === undefined) {
          return 1;
        }
        if (bOrder === undefined) {
          return -1;
        }
        return aOrder - bOrder;
      }) as ShoppingListWithOrder[];
    syncState(state);
    return ok({ success: true });
  }

  const shoppingClearMatch = path.match(/^\/api\/shopping-lists\/([^/]+)\/items\/clear-completed$/);
  if (shoppingClearMatch && method === "POST") {
    const listId = decodeURIComponent(shoppingClearMatch[1] || "");
    const list = getShoppingList(state, listId);
    if (!list) {
      return notFound();
    }
    if (hasKey(body, "action") && body.action !== "delete") {
      return badRequest("Invalid action");
    }
    list.items = list.items.filter(item => !item.checked);
    list.updatedAt = nowIso() as never;
    syncState(state);
    return ok({ success: true });
  }

  const shoppingItemsMatch = path.match(/^\/api\/shopping-lists\/([^/]+)\/items$/);
  if (shoppingItemsMatch && method === "POST") {
    const listId = decodeURIComponent(shoppingItemsMatch[1] || "");
    const list = getShoppingList(state, listId);
    if (!list) {
      return notFound();
    }
    const item = {
      id: createDemoId("demo-shop-item"),
      name: asTrimmedStringOrNull(body.name) ?? "",
      quantity: asNumber(body.quantity) ?? 1,
      unit: asTrimmedStringOrNull(body.unit),
      checked: asBoolean(body.checked) ?? false,
      notes: asTrimmedStringOrNull(body.notes),
      order: nextOrder(list.items),
      shoppingListId: listId,
      label: asTrimmedStringOrNull(body.label),
      food: asTrimmedStringOrNull(body.food),
    };
    list.items = [...list.items, item as never];
    list.updatedAt = nowIso() as never;
    syncState(state);
    return ok(item);
  }

  const shoppingListMatch = path.match(/^\/api\/shopping-lists\/([^/]+)$/);
  if (shoppingListMatch) {
    const listId = decodeURIComponent(shoppingListMatch[1] || "");
    const list = getShoppingList(state, listId);
    if (!list) {
      return notFound();
    }
    if (method === "PUT") {
      const name = asTrimmedStringOrNull(body.name);
      if (name) {
        list.name = name;
      }
      list.updatedAt = nowIso() as never;
      syncState(state);
      return ok(getShoppingList(state, listId) ?? list);
    }
    if (method === "DELETE") {
      state.shoppingLists = state.shoppingLists.filter(entry => entry.id !== listId);
      syncState(state);
      return ok({ success: true });
    }
    return notFound();
  }

  if (path === "/api/shopping-list-items/reorder" && method === "PUT") {
    const itemIds = asArray(body.itemIds)
      .filter(id => typeof id === "string");
    const firstItemId = itemIds[0];
    if (!firstItemId) {
      return badRequest("Item IDs array is required");
    }
    const location = getShoppingListItem(state, firstItemId);
    if (!location) {
      return notFound();
    }
    const orderMap = new Map(itemIds.map((id, index) => [id, index]));
    location.list.items = location.list.items
      .map((item) => {
        const order = orderMap.get(item.id);
        return order === undefined ? item : { ...item, order };
      })
      .sort(compareOrder);
    location.list.updatedAt = nowIso() as never;
    syncState(state);
    return ok({ success: true });
  }

  const shoppingItemMatch = path.match(/^\/api\/shopping-list-items\/([^/]+)$/);
  if (shoppingItemMatch && method === "PUT") {
    const itemId = decodeURIComponent(shoppingItemMatch[1] || "");
    const location = getShoppingListItem(state, itemId);
    if (!location) {
      return notFound();
    }
    const item = location.item;
    if (hasKey(body, "name")) {
      const name = asTrimmedStringOrNull(body.name);
      if (name) {
        item.name = name;
      }
    }
    if (hasKey(body, "quantity")) {
      const quantity = asNumber(body.quantity);
      if (quantity !== null) {
        item.quantity = quantity as never;
      }
    }
    if (hasKey(body, "unit")) {
      item.unit = asTrimmedStringOrNull(body.unit) as never;
    }
    if (hasKey(body, "checked")) {
      const checked = asBoolean(body.checked);
      if (checked !== null) {
        item.checked = checked as never;
      }
    }
    if (hasKey(body, "notes")) {
      item.notes = asTrimmedStringOrNull(body.notes) as never;
    }
    if (hasKey(body, "order")) {
      const order = asNumber(body.order);
      if (order !== null) {
        item.order = order as never;
      }
    }
    if (hasKey(body, "label")) {
      item.label = asTrimmedStringOrNull(body.label) as never;
    }
    if (hasKey(body, "food")) {
      item.food = asTrimmedStringOrNull(body.food) as never;
    }
    location.list.updatedAt = nowIso() as never;
    syncState(state);
    return ok(item);
  }

  if (path === "/api/calendar-events" && method === "GET") {
    const events = filterEventsByRange(
      [...state.calendarEvents].sort(compareDateAsc),
      url.searchParams.get("start"),
      url.searchParams.get("end"),
    );
    return ok(events);
  }

  if (path === "/api/calendar-events" && method === "POST") {
    const users = asArray(body.users)
      .map((entry) => {
        const userId = asString(asRecord(entry).id);
        return getUser(state, userId);
      })
      .filter((user): user is User => Boolean(user))
      .map(user => ({
        id: user.id,
        name: user.name,
        avatar: user.avatar ?? null,
        color: user.color ?? null,
      }));
    const event = {
      id: createDemoId("demo-event"),
      title: asTrimmedStringOrNull(body.title) ?? "",
      description: asTrimmedStringOrNull(body.description),
      start: toIsoString(body.start) ?? nowIso(),
      end: toIsoString(body.end) ?? toIsoString(body.start) ?? nowIso(),
      allDay: asBoolean(body.allDay) ?? false,
      color: hasKey(body, "color") ? cloneValue(body.color) : null,
      location: asTrimmedStringOrNull(body.location),
      ical_event: hasKey(body, "ical_event") ? cloneValue(body.ical_event) : null,
      users,
    } as unknown as CalendarEvent;
    state.calendarEvents.push(event);
    syncState(state);
    const created = state.calendarEvents.find(entry => entry.id === event.id) ?? event;
    return ok(created);
  }

  const calendarEventMatch = path.match(/^\/api\/calendar-events\/([^/]+)$/);
  if (calendarEventMatch) {
    const requestedId = decodeURIComponent(calendarEventMatch[1] || "");
    const actualId = getBaseCalendarEventId(requestedId);
    const event = state.calendarEvents.find(entry => entry.id === actualId) ?? null;
    if (!event) {
      return notFound();
    }
    if (method === "GET") {
      return ok(event);
    }
    if (method === "PUT") {
      if (hasKey(body, "title")) {
        const title = asTrimmedStringOrNull(body.title);
        if (title) {
          event.title = title;
        }
      }
      if (hasKey(body, "description")) {
        event.description = asTrimmedStringOrNull(body.description) as never;
      }
      if (requestedId === actualId && hasKey(body, "start")) {
        event.start = (toIsoString(body.start) ?? event.start) as never;
      }
      if (requestedId === actualId && hasKey(body, "end")) {
        event.end = (toIsoString(body.end) ?? event.end) as never;
      }
      if (hasKey(body, "allDay")) {
        const allDay = asBoolean(body.allDay);
        if (allDay !== null) {
          event.allDay = allDay;
        }
      }
      if (hasKey(body, "color")) {
        event.color = cloneValue(body.color) as never;
      }
      if (hasKey(body, "location")) {
        event.location = asTrimmedStringOrNull(body.location) as never;
      }
      if (hasKey(body, "ical_event")) {
        event.ical_event = cloneValue(body.ical_event) as never;
      }
      if (hasKey(body, "users")) {
        event.users = asArray(body.users)
          .map((entry) => {
            const userId = asString(asRecord(entry).id);
            return getUser(state, userId);
          })
          .filter((user): user is User => Boolean(user))
          .map(user => ({
            id: user.id,
            name: user.name,
            avatar: user.avatar ?? null,
            color: user.color ?? null,
          }));
      }
      syncState(state);
      const updated = state.calendarEvents.find(entry => entry.id === actualId) ?? event;
      return ok(updated);
    }
    if (method === "DELETE") {
      state.calendarEvents = state.calendarEvents.filter(entry => entry.id !== actualId);
      syncState(state);
      return ok({
        success: true,
        message: requestedId === actualId
          ? "Event deleted successfully"
          : "Entire recurring series deleted",
      });
    }
    return notFound();
  }

  return notFound();
}
