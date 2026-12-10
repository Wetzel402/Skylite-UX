import { consola } from "consola";

import type { CreateUserInput, User, UserWithOrder } from "~/types/database";

import {
  createDemoId,
  ensureDemoStore,
  isDemoMode,
  resolveEmbeddedUser,
  resolveEmbeddedUsers,
  setNuxtData,
} from "~/lib/demo";
import { getIntegrationCacheKey } from "~/types/sync";

function syncDemoUsers(users: User[]) {
  const store = ensureDemoStore();
  store.value.users = users;
  setNuxtData("users", users);
}

export function useUsers() {
  const loading = ref(false);
  const error = ref<string | null>(null);

  const { data: users } = useNuxtData<User[]>("users");

  const { data: currentUser } = useNuxtData<User | null>("current-user");

  const currentUsers = computed(() => users.value || []);

  const fetchUsers = async () => {
    loading.value = true;
    error.value = null;
    try {
      if (!isDemoMode()) {
        await refreshNuxtData("users");
      }
      return currentUsers.value;
    }
    catch (err) {
      error.value = "Failed to fetch users";
      consola.error("Use Users: Error fetching users:", err);
      throw err;
    }
    finally {
      loading.value = false;
    }
  };

  const createUser = async (userData: CreateUserInput) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const now = new Date();
        const newUser = {
          id: createDemoId("demo-user"),
          name: userData.name,
          email: userData.email ?? null,
          avatar: userData.avatar ?? null,
          color: userData.color ?? null,
          todoOrder: store.value.users.length,
          createdAt: now,
          updatedAt: now,
        };
        syncDemoUsers([...store.value.users, newUser]);
        const newColumn = {
          id: createDemoId("demo-column"),
          name: newUser.name,
          order: store.value.todoColumns.length,
          isDefault: true,
          userId: newUser.id,
          user: {
            id: newUser.id,
            name: newUser.name,
            avatar: newUser.avatar,
          },
          _count: { todos: 0 },
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        store.value.todoColumns = [...store.value.todoColumns, newColumn];
        setNuxtData("todo-columns", [...store.value.todoColumns]);
        return newUser;
      }

      const newUser = await $fetch<UserWithOrder>("/api/users", {
        method: "POST",
        body: userData,
      });

      await refreshNuxtData("users");

      await refreshNuxtData("todo-columns");

      return newUser;
    }
    catch (err) {
      error.value = "Failed to create user";
      consola.error("Use Users: Error creating user:", err);
      throw err;
    }
  };

  const updateUser = async (id: string, updates: Partial<User>) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        const nextUsers = store.value.users.map((user) => {
          if (user.id !== id)
            return user;
          return {
            ...user,
            ...updates,
            updatedAt: new Date(),
          };
        });
        const updatedUser = nextUsers.find(user => user.id === id);
        const usersById = new Map(nextUsers.map(user => [user.id, user]));
        syncDemoUsers(nextUsers);
        store.value.todoColumns = store.value.todoColumns.map((column) => {
          if (!column.user || column.user.id !== id)
            return column;
          const resolved = resolveEmbeddedUser(column.user, usersById);
          return {
            ...column,
            name: column.userId ? resolved.name : column.name,
            user: {
              id: resolved.id,
              name: resolved.name,
              avatar: resolved.avatar ?? null,
            },
          };
        });
        setNuxtData("todo-columns", [...store.value.todoColumns]);
        store.value.todos = store.value.todos.map((todo) => {
          if (!todo.todoColumn?.user || todo.todoColumn.user.id !== id)
            return todo;
          const column = store.value.todoColumns.find(item => item.id === todo.todoColumnId);
          const resolved = resolveEmbeddedUser(todo.todoColumn.user, usersById);
          return {
            ...todo,
            todoColumn: {
              ...todo.todoColumn,
              name: column?.name ?? todo.todoColumn.name,
              user: {
                id: resolved.id,
                name: resolved.name,
                avatar: resolved.avatar ?? null,
              },
            },
          };
        });
        setNuxtData("todos", store.value.todos);
        store.value.calendarEvents = store.value.calendarEvents.map(event => ({
          ...event,
          users: resolveEmbeddedUsers(event.users, usersById),
        }));
        setNuxtData("calendar-events", store.value.calendarEvents);
        store.value.integrationCalendarEvents = Object.fromEntries(
          Object.entries(store.value.integrationCalendarEvents).map(([integrationId, events]) => {
            const nextEvents = events.map(event => ({
              ...event,
              users: resolveEmbeddedUsers(event.users, usersById),
            }));
            setNuxtData(getIntegrationCacheKey("calendar", integrationId), nextEvents);
            return [integrationId, nextEvents];
          }),
        );
        store.value.shiftsAssignments = Object.fromEntries(
          Object.entries(store.value.shiftsAssignments).map(([integrationId, assignments]) => {
            const nextAssignments = assignments.map((assignment) => {
              if (!assignment.user || assignment.user.id !== id)
                return assignment;
              const resolved = resolveEmbeddedUser(assignment.user, usersById);
              return {
                ...assignment,
                user: {
                  id: resolved.id,
                  name: resolved.name,
                  avatar: resolved.avatar ?? null,
                  color: resolved.color ?? null,
                },
              };
            });
            setNuxtData(`shifts-assignments-${integrationId}`, nextAssignments);
            return [integrationId, nextAssignments];
          }),
        );
        if (currentUser.value?.id === id && updatedUser) {
          setNuxtData("current-user", updatedUser);
        }
        return updatedUser;
      }

      const updatedUser = await $fetch<User>(`/api/users/${id}`, {
        method: "PUT",
        body: updates,
      });

      await refreshNuxtData("users");
      await refreshNuxtData("todo-columns");
      await refreshNuxtData("todos");
      await refreshNuxtData("calendar-events");

      return updatedUser;
    }
    catch (err) {
      error.value = "Failed to update user";
      consola.error("Use Users: Error updating user:", err);
      throw err;
    }
  };

  const selectUser = async (user: User) => {
    try {
      await useAsyncData("current-user", () => Promise.resolve(user), {
        server: false,
        lazy: false,
      });
    }
    catch (err) {
      error.value = "Failed to select user";
      consola.error("Use Users: Error selecting user:", err);
      throw err;
    }
  };

  const loadCurrentUser = async () => {
    try {
      await useAsyncData("current-user", () => Promise.resolve(null), {
        server: false,
        lazy: false,
      });
    }
    catch (err) {
      error.value = "Failed to load current user";
      consola.error("Use Users: Error loading current user:", err);
      throw err;
    }
  };

  const clearCurrentUser = async () => {
    try {
      await useAsyncData("current-user", () => Promise.resolve(null), {
        server: false,
        lazy: false,
      });
    }
    catch (err) {
      error.value = "Failed to clear current user";
      consola.error("Use Users: Error clearing current user:", err);
      throw err;
    }
  };

  const deleteUser = async (userId: string) => {
    try {
      if (isDemoMode()) {
        const store = ensureDemoStore();
        syncDemoUsers(store.value.users.filter(user => user.id !== userId));
        const removedColumnIds = new Set(
          store.value.todoColumns
            .filter(column => column.userId === userId)
            .map(column => column.id),
        );
        store.value.todos = store.value.todos.filter(todo => !todo.todoColumnId || !removedColumnIds.has(todo.todoColumnId));
        setNuxtData("todos", store.value.todos);
        store.value.todoColumns = store.value.todoColumns.filter(column => column.userId !== userId);
        setNuxtData("todo-columns", [...store.value.todoColumns]);
        if (currentUser.value?.id === userId) {
          await clearCurrentUser();
        }
        return true;
      }

      await $fetch(`/api/users/${userId}`, {
        method: "DELETE" as const,
      });

      if (currentUser.value?.id === userId) {
        await clearCurrentUser();
      }

      await refreshNuxtData("users");
      await refreshNuxtData("todo-columns");

      return true;
    }
    catch (err) {
      error.value = "Failed to delete user";
      consola.error("Use Users: Error deleting user:", err);
      throw err;
    }
  };

  return {
    users: readonly(currentUsers),
    currentUser: readonly(currentUser),
    loading: readonly(loading),
    error: readonly(error),
    fetchUsers,
    createUser,
    updateUser,
    deleteUser,
    selectUser,
    loadCurrentUser,
    clearCurrentUser,
  };
}
