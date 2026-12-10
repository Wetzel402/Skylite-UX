import { calculateNextDueDate } from "~~/server/utils/rrule";
import { consola } from "consola";

import type { ICalEvent } from "~/types/calendar";
import type {
  CreateTodoInput,
  TodoWithOrder,
  TodoWithUser,
  UpdateTodoInput,
} from "~/types/database";

import { createDemoId, ensureDemoStore, isDemoMode, setNuxtData } from "~/lib/demo";

function getClientDateString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}T00:00:00`;
}

function syncDemoTodos(todos: TodoWithUser[]) {
  const store = ensureDemoStore();
  store.value.todos = todos;
  setNuxtData("todos", todos);

  const counts = new Map<string, number>();
  for (const todo of todos) {
    if (!todo.todoColumnId)
      continue;
    counts.set(todo.todoColumnId, (counts.get(todo.todoColumnId) || 0) + 1);
  }

  const columns = store.value.todoColumns.map(column => ({
    ...column,
    _count: {
      ...column._count,
      todos: counts.get(column.id) || 0,
    },
  }));
  store.value.todoColumns = columns;
  setNuxtData("todo-columns", [...columns]);
}

function appendDemoRecurringOccurrence(
  todos: TodoWithUser[],
  completedTodo: TodoWithUser,
  clientDate: string,
) {
  if (!completedTodo.recurringGroupId || !completedTodo.rrule)
    return todos;

  const completedDueMs = completedTodo.dueDate
    ? new Date(completedTodo.dueDate).getTime()
    : null;
  const hasPendingSuccessor = todos.some((todo) => {
    if (
      todo.recurringGroupId !== completedTodo.recurringGroupId
      || todo.completed
      || todo.id === completedTodo.id
    ) {
      return false;
    }
    if (completedDueMs === null)
      return true;
    if (!todo.dueDate)
      return false;
    return new Date(todo.dueDate).getTime() > completedDueMs;
  });
  if (hasPendingSuccessor)
    return todos;

  const todoRrule = completedTodo.rrule as ICalEvent["rrule"];
  const firstTodo = [...todos]
    .filter(todo => todo.recurringGroupId === completedTodo.recurringGroupId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())[0];

  if (!firstTodo?.dueDate)
    return todos;

  const originalDTSTART = new Date(firstTodo.dueDate);
  originalDTSTART.setHours(0, 0, 0, 0);

  const referenceDate = new Date(clientDate);
  referenceDate.setHours(0, 0, 0, 0);

  const previousDueDate = completedTodo.dueDate ? new Date(completedTodo.dueDate) : null;
  const nextDueDate = calculateNextDueDate(
    todoRrule,
    originalDTSTART,
    previousDueDate,
    referenceDate,
  );

  if (nextDueDate === null)
    return todos;

  const maxOrder = todos
    .filter(todo => todo.todoColumnId === completedTodo.todoColumnId && !todo.completed)
    .reduce((max, todo) => Math.max(max, todo.order ?? 0), 0);

  const now = new Date();
  return [
    ...todos,
    {
      title: completedTodo.title,
      description: completedTodo.description,
      priority: completedTodo.priority,
      dueDate: nextDueDate,
      todoColumnId: completedTodo.todoColumnId,
      order: maxOrder + 1,
      recurringGroupId: completedTodo.recurringGroupId,
      rrule: completedTodo.rrule,
      completed: false,
      id: createDemoId("demo-todo"),
      createdAt: now,
      updatedAt: now,
      todoColumn: completedTodo.todoColumn,
    },
  ];
}

export function useTodos() {
  const loading = ref(false);
  const error = ref<string | null>(null);

  const { data: todos } = useNuxtData<TodoWithUser[]>("todos");

  const currentTodos = computed(() => todos.value || []);

  const fetchTodos = async () => {
    loading.value = true;
    error.value = null;
    try {
      if (!isDemoMode()) {
        await refreshNuxtData("todos");
      }
      consola.debug("Use Todos: Todos refreshed successfully");
      return currentTodos.value;
    }
    catch (err) {
      error.value = "Failed to fetch todos";
      consola.error("Use Todos: Error fetching todos:", err);
      throw err;
    }
    finally {
      loading.value = false;
    }
  };

  const createTodo = async (todoData: CreateTodoInput) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const column = store.value.todoColumns.find(item => item.id === todoData.todoColumnId);
        const now = new Date();
        const recurringGroupId = todoData.rrule
          ? (todoData.recurringGroupId || crypto.randomUUID())
          : (todoData.recurringGroupId ?? null);
        const newTodo = {
          ...todoData,
          recurringGroupId,
          id: createDemoId("demo-todo"),
          createdAt: now,
          updatedAt: now,
          todoColumn: column
            ? {
                id: column.id,
                name: column.name,
                user: column.user ?? null,
              }
            : null,
        } as TodoWithUser;
        syncDemoTodos([...store.value.todos, newTodo]);
        return newTodo;
      }

      const clientDate = getClientDateString();

      const requestBody = {
        ...todoData,
        clientDate,
      };

      const newTodo = await $fetch<TodoWithOrder>("/api/todos", {
        method: "POST",
        body: requestBody,
      });

      await refreshNuxtData("todos");

      return newTodo;
    }
    catch (err) {
      error.value = "Failed to create todo";
      consola.error("Use Todos: Error creating todo:", err);
      throw err;
    }
  };

  const updateTodo = async (id: string, updates: UpdateTodoInput) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const currentTodo = store.value.todos.find(todo => todo.id === id);
        const nextTodos = store.value.todos.map((todo) => {
          if (todo.id !== id)
            return todo;
          const columnId = updates.todoColumnId ?? todo.todoColumnId;
          const column = store.value.todoColumns.find(item => item.id === columnId);
          const rrule = updates.rrule !== undefined ? updates.rrule : todo.rrule;
          const recurringGroupId = rrule
            ? todo.recurringGroupId || crypto.randomUUID()
            : null;
          return {
            ...todo,
            ...updates,
            rrule: rrule ?? null,
            recurringGroupId,
            updatedAt: new Date(),
            todoColumn: column && todo.todoColumn
              ? {
                  ...todo.todoColumn,
                  id: column.id,
                  name: column.name,
                  user: column.user ?? null,
                }
              : column
                ? {
                    id: column.id,
                    name: column.name,
                    createdAt: new Date(column.createdAt),
                    updatedAt: new Date(column.updatedAt),
                    userId: column.userId,
                    order: column.order,
                    isDefault: column.isDefault,
                    user: column.user ?? null,
                  }
                : todo.todoColumn,
          };
        });
        const updatedTodo = nextTodos.find(todo => todo.id === id);
        const withOccurrence = updates.completed
          && currentTodo
          && !currentTodo.completed
          && updatedTodo
          ? appendDemoRecurringOccurrence(nextTodos, updatedTodo, getClientDateString())
          : nextTodos;
        syncDemoTodos(withOccurrence);
        return updatedTodo;
      }

      const clientDate = getClientDateString();

      const updatedTodo = await $fetch<TodoWithOrder>(`/api/todos/${id}`, {
        method: "PUT",
        body: {
          ...updates,
          clientDate,
        },
      });

      await refreshNuxtData("todos");

      return updatedTodo;
    }
    catch (err) {
      error.value = "Failed to update todo";
      consola.error("Use Todos: Error updating todo:", err);
      throw err;
    }
  };

  const toggleTodo = async (id: string, completed: boolean) => {
    return updateTodo(id, { completed });
  };

  const deleteTodo = async (id: string, stopRecurrence = false) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const todo = store.value.todos.find(item => item.id === id);
        if (!todo)
          return;
        const nextTodos = todo.recurringGroupId && todo.rrule && !stopRecurrence
          ? appendDemoRecurringOccurrence(store.value.todos, todo, getClientDateString())
          : store.value.todos;
        syncDemoTodos(nextTodos.filter(item => item.id !== id));
        return;
      }

      const clientDate = getClientDateString();

      const params = new URLSearchParams();
      if (stopRecurrence) {
        params.append("stopRecurrence", "true");
      }
      params.append("clientDate", clientDate);

      const url = `/api/todos/${id}?${params.toString()}`;

      await $fetch(url, {
        method: "DELETE",
      });

      await refreshNuxtData("todos");
    }
    catch (err) {
      error.value = "Failed to delete todo";
      consola.error("Use Todos: Error deleting todo:", err);
      throw err;
    }
  };

  const clearCompleted = async (
    columnId: string,
    completedTodos?: TodoWithOrder[],
  ) => {
    try {
      let todosToDelete: TodoWithOrder[] = [];

      if (completedTodos && completedTodos.length > 0) {
        todosToDelete = completedTodos;
      }
      else {
        todosToDelete = currentTodos.value.filter(
          t => t.todoColumnId === columnId && t.completed,
        );
      }

      if (todosToDelete.length === 0)
        return;

      if (isDemoMode()) {
        const ids = new Set(todosToDelete.map(todo => todo.id));
        const store = ensureDemoStore();
        syncDemoTodos(store.value.todos.filter(todo => !ids.has(todo.id)));
        return;
      }

      await $fetch(`/api/todo-columns/${columnId}/todos/clear-completed`, {
        method: "POST",
        body: { action: "delete" },
      });

      await refreshNuxtData("todos");
    }
    catch (err) {
      error.value = "Failed to clear completed todos";
      consola.error("Use Todos: Error clearing completed todos:", err);
      throw err;
    }
  };

  return {
    todos: readonly(currentTodos),
    loading: readonly(loading),
    error: readonly(error),
    fetchTodos,
    createTodo,
    updateTodo,
    toggleTodo,
    deleteTodo,
    clearCompleted,
  };
}
