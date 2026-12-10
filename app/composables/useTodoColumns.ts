import { consola } from "consola";

import type { TodoColumn } from "~/types/database";

import { createDemoId, ensureDemoStore, isDemoMode, nextOrder, setNuxtData } from "~/lib/demo";
import { getErrorMessage } from "~/types/errors";

function syncDemoColumns(columns: TodoColumn[]) {
  const store = ensureDemoStore();
  store.value.todoColumns = columns;
  setNuxtData("todo-columns", [...columns]);
}

export function useTodoColumns() {
  const loading = ref(false);
  const error = ref<string | null>(null);

  const { data: todoColumns } = useNuxtData<TodoColumn[]>("todo-columns");

  const currentTodoColumns = computed(() => todoColumns.value || []);

  const fetchTodoColumns = async () => {
    loading.value = true;
    try {
      if (!isDemoMode()) {
        await refreshNuxtData("todo-columns");
      }
      consola.debug("Use Todo Columns: Todo columns refreshed successfully");
    }
    catch (err) {
      error.value
        = getErrorMessage(err, "Failed to fetch todo columns");
      consola.error("Use Todo Columns: Failed to fetch todo columns:", err);
      throw err;
    }
    finally {
      loading.value = false;
    }
  };

  const createTodoColumn = async (columnData: {
    name: string;
    userId?: string;
    isDefault?: boolean;
  }) => {
    loading.value = true;
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const user = columnData.userId
          ? store.value.users.find(item => item.id === columnData.userId)
          : null;
        const newColumn = {
          id: createDemoId("demo-column"),
          name: columnData.name,
          order: nextOrder(store.value.todoColumns),
          isDefault: columnData.isDefault ?? false,
          userId: columnData.userId ?? null,
          user: user
            ? {
                id: user.id,
                name: user.name,
                avatar: user.avatar ?? null,
              }
            : null,
          _count: { todos: 0 },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        syncDemoColumns([...store.value.todoColumns, newColumn]);
        error.value = null;
        return newColumn;
      }

      const newColumn = await $fetch("/api/todo-columns", {
        method: "POST",
        body: columnData,
      });

      await refreshNuxtData("todo-columns");

      error.value = null;
      return newColumn;
    }
    catch (err) {
      error.value
        = getErrorMessage(err, "Failed to create todo column");
      consola.error("Use Todo Columns: Failed to create todo column:", err);
      throw err;
    }
    finally {
      loading.value = false;
    }
  };

  const updateTodoColumn = async (
    columnId: string,
    updates: { name?: string },
  ) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const nextColumns = store.value.todoColumns.map((column) => {
          if (column.id !== columnId)
            return column;
          return {
            ...column,
            ...updates,
            updatedAt: new Date().toISOString(),
          };
        });
        const updatedColumn = nextColumns.find(column => column.id === columnId);
        syncDemoColumns(nextColumns);
        if (updates.name !== undefined) {
          const name = updates.name;
          store.value.todos = store.value.todos.map((todo) => {
            if (todo.todoColumnId !== columnId || !todo.todoColumn)
              return todo;
            return {
              ...todo,
              todoColumn: {
                ...todo.todoColumn,
                name,
              },
            };
          });
          setNuxtData("todos", store.value.todos);
        }
        error.value = null;
        return updatedColumn;
      }

      const updatedColumn = await $fetch<TodoColumn>(
        `/api/todo-columns/${columnId}`,
        {
          method: "PUT",
          body: updates,
        },
      );

      await refreshNuxtData("todo-columns");

      error.value = null;
      return updatedColumn;
    }
    catch (err) {
      error.value
        = getErrorMessage(err, "Failed to update todo column");
      consola.error("Use Todo Columns: Failed to update todo column:", err);
      throw err;
    }
  };

  const deleteTodoColumn = async (columnId: string) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        syncDemoColumns(store.value.todoColumns.filter(column => column.id !== columnId));
        store.value.todos = store.value.todos.filter(todo => todo.todoColumnId !== columnId);
        setNuxtData("todos", store.value.todos);
        error.value = null;
        return true;
      }

      const response = await fetch(`/api/todo-columns/${columnId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error("Failed to delete todo column");
      }

      await refreshNuxtData("todo-columns");

      error.value = null;
      return true;
    }
    catch (err) {
      error.value
        = getErrorMessage(err, "Failed to delete todo column");
      consola.error("Use Todo Columns: Failed to delete todo column:", err);
      throw err;
    }
  };

  const reorderTodoColumns = async (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex)
      return;

    const columns = [...currentTodoColumns.value];
    const movedColumn = columns.splice(fromIndex, 1)[0];
    if (movedColumn) {
      columns.splice(toIndex, 0, movedColumn);
    }

    const reorders = columns.map((column, index) => ({
      id: column.id,
      order: index,
    }));

    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const orderMap = new Map(reorders.map(item => [item.id, item.order]));
        syncDemoColumns(store.value.todoColumns.map(column => ({
          ...column,
          order: orderMap.get(column.id) ?? column.order,
        })).sort((a, b) => a.order - b.order));
        error.value = null;
        return;
      }

      await $fetch("/api/todo-columns/reorder", {
        method: "PUT",
        body: { reorders },
      });

      await refreshNuxtData("todo-columns");

      error.value = null;
    }
    catch (err) {
      error.value
        = getErrorMessage(err, "Failed to reorder todo columns");
      consola.error("Use Todo Columns: Failed to reorder todo columns:", err);
      throw err;
    }
  };

  return {
    todoColumns: readonly(currentTodoColumns),
    loading: readonly(loading),
    error: readonly(error),
    fetchTodoColumns,
    createTodoColumn,
    updateTodoColumn,
    deleteTodoColumn,
    reorderTodoColumns,
  };
}
