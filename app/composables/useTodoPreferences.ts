import type { TodoDueRange, TodoSortMode } from "~/types/ui";

import { PREFERENCE_COOKIE_OPTIONS, readStoredClientPreferences } from "~/composables/useClientPreferences";
import {
  TODO_DUE_RANGE_OPTIONS,
  TODO_SORT_OPTIONS,
} from "~/types/ui";

const DUE_RANGE_COOKIE = "skylite-todo-due-range";
const SORT_BY_COOKIE = "skylite-todo-sort-by";

const VALID_DUE_RANGES = new Set(TODO_DUE_RANGE_OPTIONS.map(o => o.value));
const VALID_SORT_MODES = new Set(TODO_SORT_OPTIONS.map(o => o.value));

function isValidDueRange(value: unknown): value is TodoDueRange {
  return typeof value === "string" && VALID_DUE_RANGES.has(value as TodoDueRange);
}

function isValidSortMode(value: unknown): value is TodoSortMode {
  return typeof value === "string" && VALID_SORT_MODES.has(value as TodoSortMode);
}

export function useTodoPreferences() {
  const dueRangeCookie = useCookie<TodoDueRange | undefined>(
    DUE_RANGE_COOKIE,
    PREFERENCE_COOKIE_OPTIONS,
  );
  const sortByCookie = useCookie<TodoSortMode | undefined>(
    SORT_BY_COOKIE,
    PREFERENCE_COOKIE_OPTIONS,
  );

  const todoDueRange = computed<TodoDueRange>(() =>
    isValidDueRange(dueRangeCookie.value) ? dueRangeCookie.value : "all",
  );
  const todoSortBy = computed<TodoSortMode>(() =>
    isValidSortMode(sortByCookie.value) ? sortByCookie.value : "date",
  );

  function setTodoDueRange(range: TodoDueRange) {
    dueRangeCookie.value = range;
  }

  function setTodoSortBy(mode: TodoSortMode) {
    sortByCookie.value = mode;
  }

  if (import.meta.client) {
    onMounted(() => {
      if (dueRangeCookie.value !== undefined && sortByCookie.value !== undefined) {
        return;
      }

      const saved = readStoredClientPreferences();
      const savedDueRange = saved?.todoDueRange;
      const savedSortBy = saved?.todoSortBy;

      if (dueRangeCookie.value === undefined && isValidDueRange(savedDueRange)) {
        dueRangeCookie.value = savedDueRange;
      }
      if (sortByCookie.value === undefined && isValidSortMode(savedSortBy)) {
        sortByCookie.value = savedSortBy;
      }
    });
  }

  return {
    todoDueRange,
    todoSortBy,
    setTodoDueRange,
    setTodoSortBy,
  };
}
