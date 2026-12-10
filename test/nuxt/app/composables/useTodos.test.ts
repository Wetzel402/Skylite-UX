import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";

import type { TodoWithOrder } from "~/types/database";

vi.mock("consola", () => ({
  consola: {
    debug: vi.fn(),
    error: vi.fn(),
  },
}));

const testDate = new Date("2026-01-26T00:00:00Z");

const {
  mockUseNuxtData,
  mockRefreshNuxtData,
  mockIsDemoMode,
  mockEnsureDemoStore,
  mockSetNuxtData,
  todosDataRef,
  demoStoreRef,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require("vue") as typeof import("vue");
  const todosRef = ref(null as TodoWithOrder[] | null);
  const storeRef = ref({
    todos: [] as TodoWithOrder[],
    todoColumns: [] as { id: string }[],
  });
  const store = new Map();
  store.set("todos", todosRef);

  const useNuxtDataMock = vi.fn((key: string) => {
    if (!store.has(key)) {
      store.set(key, ref(null));
    }
    return { data: store.get(key)! };
  });

  const refreshNuxtDataMock = vi.fn(async (key: string) => {
    if (key === "todos" && store.has(key)) {
      store.get(key)!.value = todosRef.value;
    }
    return undefined;
  });

  const setNuxtDataMock = vi.fn((key: string, value: TodoWithOrder[] | null) => {
    if (key === "todos")
      todosRef.value = value;
  });

  return {
    mockUseNuxtData: useNuxtDataMock,
    mockRefreshNuxtData: refreshNuxtDataMock,
    mockIsDemoMode: vi.fn(() => false),
    mockEnsureDemoStore: vi.fn(() => storeRef),
    mockSetNuxtData: setNuxtDataMock,
    todosDataRef: todosRef,
    demoStoreRef: storeRef,
  };
});

mockNuxtImport("useNuxtData", () => mockUseNuxtData);
mockNuxtImport("refreshNuxtData", () => mockRefreshNuxtData);

vi.mock("../../../../app/lib/demo", async () => {
  const actual = await vi.importActual<typeof import("../../../../app/lib/demo")>("../../../../app/lib/demo");
  return {
    ...actual,
    isDemoMode: () => mockIsDemoMode(),
    ensureDemoStore: () => mockEnsureDemoStore(),
    setNuxtData: mockSetNuxtData,
  };
});

import { useTodos } from "../../../../app/composables/useTodos";

describe("useTodos", () => {
  const todoColumn = {
    id: "column-1",
    name: "To Do",
    order: 1,
    isDefault: true,
    userId: "user-1",
    createdAt: testDate,
    updatedAt: testDate,
    user: { id: "user-1", name: "Test User", avatar: null },
  };

  const mockTodos: TodoWithOrder[] = [
    {
      id: "todo-1",
      title: "Test Todo 1",
      description: "Description 1",
      priority: "MEDIUM",
      completed: false,
      order: 1,
      dueDate: null,
      todoColumnId: "column-1",
      recurringGroupId: null,
      rrule: null,
      createdAt: testDate,
      updatedAt: testDate,
      todoColumn,
    },
    {
      id: "todo-2",
      title: "Test Todo 2",
      description: "Description 2",
      priority: "HIGH",
      completed: false,
      order: 2,
      dueDate: null,
      todoColumnId: "column-1",
      recurringGroupId: null,
      rrule: null,
      createdAt: testDate,
      updatedAt: testDate,
      todoColumn,
    },
    {
      id: "todo-3",
      title: "Test Todo 3",
      description: "Description 3",
      priority: "LOW",
      completed: true,
      order: 3,
      dueDate: null,
      todoColumnId: "column-1",
      recurringGroupId: null,
      rrule: null,
      createdAt: testDate,
      updatedAt: testDate,
      todoColumn,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsDemoMode.mockReturnValue(false);
    todosDataRef.value = [...mockTodos];
    demoStoreRef.value = {
      todos: [...mockTodos],
      todoColumns: [todoColumn],
    };
  });

  it("should return todos from useNuxtData", () => {
    const { todos } = useTodos();
    expect(todos.value).toEqual(mockTodos);
  });

  it("should return empty array when todos data is null", () => {
    todosDataRef.value = null;
    const { todos } = useTodos();
    expect(todos.value).toEqual([]);
  });

  it("should have loading state", () => {
    const { loading } = useTodos();
    expect(loading.value).toBe(false);
  });

  it("should have error state", () => {
    const { error } = useTodos();
    expect(error.value).toBeNull();
  });

  describe("fetchTodos", () => {
    it("should fetch todos successfully", async () => {
      const { fetchTodos, loading } = useTodos();

      const result = await fetchTodos();

      expect(mockRefreshNuxtData).toHaveBeenCalledWith("todos");
      expect(loading.value).toBe(false);
      expect(result).toEqual(mockTodos);
    });

    it("should set loading to true during fetch", async () => {
      mockRefreshNuxtData.mockImplementation(
        () => new Promise(resolve => setTimeout(resolve, 100)),
      );
      const { fetchTodos, loading } = useTodos();

      const fetchPromise = fetchTodos();
      expect(loading.value).toBe(true);

      await fetchPromise;
      expect(loading.value).toBe(false);
    });

    it("should handle fetch errors", async () => {
      const error = new Error("Fetch failed");
      mockRefreshNuxtData.mockRejectedValue(error);
      const { fetchTodos, error: errorState } = useTodos();

      await expect(fetchTodos()).rejects.toThrow("Fetch failed");
      expect(errorState.value).toBe("Failed to fetch todos");
    });
  });

  describe("clearCompleted", () => {
    it("should not call API if no completed todos", async () => {
      todosDataRef.value = [mockTodos[0]!];
      const { clearCompleted } = useTodos();
      await clearCompleted("column-1");
      expect(mockRefreshNuxtData).not.toHaveBeenCalled();
    });
  });

  describe("updateTodo demo recurrence", () => {
    it("creates recurringGroupId when enabling recurrence on an existing todo", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const dueDate = new Date("2026-01-26T23:59:59.999Z");
      const todo = {
        ...mockTodos[0]!,
        id: "demo-todo-plain",
        completed: false,
        dueDate,
        recurringGroupId: null,
        rrule: null,
      };
      demoStoreRef.value = {
        todos: [todo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [todo];

      const { updateTodo, toggleTodo } = useTodos();
      const updated = await updateTodo("demo-todo-plain", {
        rrule: { freq: "WEEKLY", interval: 1 },
      });

      expect(updated?.rrule).toEqual({ freq: "WEEKLY", interval: 1 });
      expect(updated?.recurringGroupId).toEqual(expect.any(String));

      await toggleTodo("demo-todo-plain", true);

      const todos = demoStoreRef.value.todos;
      expect(todos).toHaveLength(2);
      expect(todos[0]?.completed).toBe(true);
      expect(todos[1]?.completed).toBe(false);
      expect(todos[1]?.recurringGroupId).toBe(updated?.recurringGroupId);
    });

    it("clears recurringGroupId when disabling recurrence", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const todo = {
        ...mockTodos[0]!,
        id: "demo-todo-recurring",
        recurringGroupId: "demo-recurring-group",
        rrule: { freq: "DAILY", interval: 1 },
      };
      demoStoreRef.value = {
        todos: [todo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [todo];

      const { updateTodo } = useTodos();
      const updated = await updateTodo("demo-todo-recurring", { rrule: null });

      expect(updated?.rrule).toBeNull();
      expect(updated?.recurringGroupId).toBeNull();
    });

    it("preserves recurringGroupId when updating without changing recurrence", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const todo = {
        ...mockTodos[0]!,
        id: "demo-todo-recurring",
        title: "Weekly chore",
        recurringGroupId: "demo-recurring-group",
        rrule: { freq: "WEEKLY", interval: 1 },
      };
      demoStoreRef.value = {
        todos: [todo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [todo];

      const { updateTodo } = useTodos();
      const updated = await updateTodo("demo-todo-recurring", { title: "Weekly chore updated" });

      expect(updated?.title).toBe("Weekly chore updated");
      expect(updated?.rrule).toEqual({ freq: "WEEKLY", interval: 1 });
      expect(updated?.recurringGroupId).toBe("demo-recurring-group");
    });
  });

  describe("deleteTodo demo recurrence", () => {
    it("creates the next occurrence when deleting only this occurrence", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const dueDate = new Date("2026-01-26T23:59:59.999Z");
      const recurringTodo = {
        ...mockTodos[0]!,
        id: "demo-todo-recurring",
        title: "Weekly chore",
        completed: false,
        dueDate,
        recurringGroupId: "demo-recurring-group",
        rrule: {
          freq: "WEEKLY",
          interval: 1,
        },
      };
      demoStoreRef.value = {
        todos: [recurringTodo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [recurringTodo];

      const { deleteTodo } = useTodos();
      await deleteTodo("demo-todo-recurring", false);

      const todos = demoStoreRef.value.todos;
      expect(todos).toHaveLength(1);
      expect(todos[0]?.id).not.toBe("demo-todo-recurring");
      expect(todos[0]?.completed).toBe(false);
      expect(todos[0]?.recurringGroupId).toBe("demo-recurring-group");
      expect(todos[0]?.title).toBe("Weekly chore");
      expect(todos[0]?.dueDate).toBeInstanceOf(Date);
      expect(todos[0]?.dueDate?.getTime()).toBeGreaterThan(dueDate.getTime());
    });

    it("removes the todo without a successor when stopping recurrence", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const recurringTodo = {
        ...mockTodos[0]!,
        id: "demo-todo-recurring",
        title: "Weekly chore",
        completed: false,
        dueDate: new Date("2026-01-26T23:59:59.999Z"),
        recurringGroupId: "demo-recurring-group",
        rrule: {
          freq: "WEEKLY",
          interval: 1,
        },
      };
      demoStoreRef.value = {
        todos: [recurringTodo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [recurringTodo];

      const { deleteTodo } = useTodos();
      await deleteTodo("demo-todo-recurring", true);

      expect(demoStoreRef.value.todos).toEqual([]);
    });

    it("removes the todo without a successor when the series is exhausted", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const dueDate = new Date("2026-01-26T23:59:59.999Z");
      const recurringTodo = {
        ...mockTodos[0]!,
        id: "demo-todo-recurring",
        title: "One-shot recurring",
        completed: false,
        dueDate,
        recurringGroupId: "demo-recurring-group",
        rrule: {
          freq: "DAILY",
          interval: 1,
          count: 1,
        },
      };
      demoStoreRef.value = {
        todos: [recurringTodo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [recurringTodo];

      const { deleteTodo } = useTodos();
      await deleteTodo("demo-todo-recurring", false);

      expect(demoStoreRef.value.todos).toEqual([]);
    });
  });

  describe("toggleTodo demo recurrence", () => {
    it("spawns the next occurrence when completing a recurring todo", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const dueDate = new Date("2026-01-26T23:59:59.999Z");
      const recurringTodo = {
        ...mockTodos[0]!,
        id: "demo-todo-recurring",
        title: "Weekly chore",
        completed: false,
        dueDate,
        recurringGroupId: "demo-recurring-group",
        rrule: {
          freq: "WEEKLY",
          interval: 1,
        },
      };
      demoStoreRef.value = {
        todos: [recurringTodo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [recurringTodo];

      const { toggleTodo } = useTodos();
      await toggleTodo("demo-todo-recurring", true);

      const todos = demoStoreRef.value.todos;
      expect(todos).toHaveLength(2);
      expect(todos[0]?.completed).toBe(true);
      expect(todos[1]?.completed).toBe(false);
      expect(todos[1]?.recurringGroupId).toBe("demo-recurring-group");
      expect(todos[1]?.title).toBe("Weekly chore");
      expect(todos[1]?.dueDate).toBeInstanceOf(Date);
      expect(todos[1]?.dueDate?.getTime()).toBeGreaterThan(dueDate.getTime());
    });

    it("does not spawn a second successor after reopen and complete again", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const dueDate = new Date("2026-01-26T23:59:59.999Z");
      const recurringTodo = {
        ...mockTodos[0]!,
        id: "demo-todo-recurring",
        title: "Weekly chore",
        completed: false,
        dueDate,
        recurringGroupId: "demo-recurring-group",
        rrule: {
          freq: "WEEKLY",
          interval: 1,
        },
      };
      demoStoreRef.value = {
        todos: [recurringTodo],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [recurringTodo];

      const { toggleTodo } = useTodos();
      await toggleTodo("demo-todo-recurring", true);
      await toggleTodo("demo-todo-recurring", false);
      await toggleTodo("demo-todo-recurring", true);

      const todos = demoStoreRef.value.todos;
      const pending = todos.filter(
        todo => todo.recurringGroupId === "demo-recurring-group" && !todo.completed,
      );
      expect(todos).toHaveLength(2);
      expect(pending).toHaveLength(1);
      expect(pending[0]?.id).not.toBe("demo-todo-recurring");
    });

    it("spawns the next occurrence when only an earlier incomplete sibling exists", async () => {
      mockIsDemoMode.mockReturnValue(true);
      const earlier = {
        ...mockTodos[0]!,
        id: "demo-todo-dec-10",
        title: "Daily chore",
        completed: false,
        dueDate: new Date("2026-12-10T23:59:59.999Z"),
        createdAt: new Date("2026-12-10T12:00:00.000Z"),
        recurringGroupId: "demo-recurring-group",
        rrule: {
          freq: "DAILY",
          interval: 1,
        },
      };
      const latest = {
        ...mockTodos[0]!,
        id: "demo-todo-dec-11",
        title: "Daily chore",
        completed: false,
        dueDate: new Date("2026-12-11T23:59:59.999Z"),
        createdAt: new Date("2026-12-11T12:00:00.000Z"),
        recurringGroupId: "demo-recurring-group",
        rrule: {
          freq: "DAILY",
          interval: 1,
        },
      };
      demoStoreRef.value = {
        todos: [earlier, latest],
        todoColumns: [todoColumn],
      };
      todosDataRef.value = [earlier, latest];

      const { toggleTodo } = useTodos();
      await toggleTodo("demo-todo-dec-11", true);

      const todos = demoStoreRef.value.todos;
      const pending = todos.filter(
        todo => todo.recurringGroupId === "demo-recurring-group" && !todo.completed,
      );
      expect(todos).toHaveLength(3);
      expect(pending).toHaveLength(2);
      expect(pending.some(todo => todo.id === "demo-todo-dec-10")).toBe(true);
      expect(
        pending.some(todo =>
          todo.id !== "demo-todo-dec-10"
          && todo.dueDate instanceof Date
          && todo.dueDate.getTime() > latest.dueDate.getTime(),
        ),
      ).toBe(true);
    });
  });
});
