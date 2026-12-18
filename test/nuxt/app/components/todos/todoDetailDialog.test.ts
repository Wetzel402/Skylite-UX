import { CalendarDate } from "@internationalized/date";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";

import type { TodoColumnBasic, TodoListItem } from "~/types/database";

import TodoDetailDialog from "../../../../../app/components/todos/todoDetailDialog.vue";
import TodoItemDialog from "../../../../../app/components/todos/todoItemDialog.vue";
import { endOfAppCalendarDay } from "../../../../../app/lib/appTimezone";
import {
  setBrowserTimezone,
  setTimezoneRegistered,
} from "../../../../../app/types/global";

function baseTodo(overrides: Partial<TodoListItem> = {}): TodoListItem {
  return {
    id: "todo-1",
    name: "Water the plants",
    notes: null,
    description: "",
    priority: "MEDIUM",
    dueDate: null,
    todoColumnId: "column-1",
    checked: false,
    order: 1,
    shoppingListId: "column-1",
    ...overrides,
  };
}

describe("TodoDetailDialog", () => {
  it("renders nothing when isOpen is false", async () => {
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: false, todo: baseTodo() },
    });
    expect(wrapper.find(".fixed").exists()).toBe(false);
  });

  it("renders nothing when todo is null", async () => {
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo: null },
    });
    expect(wrapper.find(".fixed").exists()).toBe(false);
  });

  it("renders the todo name, priority, and description when open", async () => {
    const todo = baseTodo({ name: "Water the plants", priority: "HIGH", description: "Every Tuesday" });
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo },
    });
    expect(wrapper.text()).toContain("Water the plants");
    expect(wrapper.text()).toContain("HIGH");
    expect(wrapper.text()).toContain("Every Tuesday");
  });

  it("shows the 'No description' fallback when description is empty", async () => {
    const todo = baseTodo({ description: "" });
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo },
    });
    expect(wrapper.text()).toContain("No description");
  });

  it("shows the 'No due date' fallback when dueDate is null", async () => {
    const todo = baseTodo({ dueDate: null });
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo },
    });
    expect(wrapper.text()).toContain("No due date");
  });

  it("shows the recurring badge only when recurringGroupId is set", async () => {
    const withRecurring = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo: baseTodo({ recurringGroupId: "group-1" }) },
    });
    expect(withRecurring.text()).toContain("Recurring");

    const withoutRecurring = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo: baseTodo({ recurringGroupId: null }) },
    });
    expect(withoutRecurring.text()).not.toContain("Recurring");
  });

  it("emits close when the header close button is clicked", async () => {
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo: baseTodo() },
    });
    await wrapper.find("button[aria-label='Close dialog']").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("emits close when the footer Close button is clicked", async () => {
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo: baseTodo() },
    });
    const closeButton = wrapper.findAll("button").find(b => b.text() === "Close");
    await closeButton?.trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("emits edit with the todo when the Edit button is clicked", async () => {
    const todo = baseTodo();
    const wrapper = await mountSuspended(TodoDetailDialog, {
      props: { isOpen: true, todo },
    });
    const editButton = wrapper.findAll("button").find(b => b.text() === "Edit");
    await editButton?.trigger("click");
    expect(wrapper.emitted("edit")?.[0]?.[0]).toMatchObject({ id: todo.id });
  });
});

describe("TodoItemDialog due date app timezone", () => {
  afterEach(() => {
    setTimezoneRegistered(false);
    setBrowserTimezone("");
  });

  it("loads an end-of-app-day due instant as the selected calendar day", async () => {
    setTimezoneRegistered(true);
    setBrowserTimezone("America/Los_Angeles");
    const dueDate = endOfAppCalendarDay(new CalendarDate(2026, 1, 15));
    expect(dueDate.toISOString()).toBe("2026-01-16T07:59:59.999Z");

    const wrapper = await mountSuspended(TodoItemDialog, {
      props: {
        isOpen: true,
        todo: baseTodo({ dueDate }),
        todoColumns: [{ id: "column-1", name: "Inbox" }],
      },
    });

    expect(wrapper.text()).toContain("Jan 15, 2026");
  });
});

describe("TodoItemDialog", () => {
  const mounted: Awaited<ReturnType<typeof mountSuspended>>[] = [];

  async function mountDialog(props: {
    isOpen: boolean;
    todo: TodoListItem | null;
    todoColumns: TodoColumnBasic[];
  }) {
    const wrapper = await mountSuspended(TodoItemDialog, { props, attachTo: document.body });
    mounted.push(wrapper);
    await nextTick();
    await nextTick();
    return wrapper;
  }

  afterEach(() => {
    mounted.splice(0).forEach(wrapper => wrapper.unmount());
  });

  it("closes on Escape", async () => {
    const wrapper = await mountDialog({ isOpen: true, todo: null, todoColumns: [] });
    await wrapper.find(".fixed.inset-0").trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toBeTruthy();
  });

  it("does not close on Escape while the priority select is open", async () => {
    const wrapper = await mountDialog({ isOpen: true, todo: null, todoColumns: [] });
    const setupState = (wrapper.vm as unknown as { $: { setupState: { priorityOpen: boolean } } }).$.setupState;
    setupState.priorityOpen = true;
    await nextTick();

    await wrapper.find(".fixed.inset-0").trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toBeUndefined();
  });

  it("does not close on Escape while the due date popover is open", async () => {
    const wrapper = await mountDialog({ isOpen: true, todo: null, todoColumns: [] });
    const setupState = (wrapper.vm as unknown as { $: { setupState: { dueDateOpen: boolean } } }).$.setupState;
    setupState.dueDateOpen = true;
    await nextTick();

    await wrapper.find(".fixed.inset-0").trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toBeUndefined();
  });

  it("dismisses delete confirmation on Escape then closes on the next Escape", async () => {
    const wrapper = await mountDialog({
      isOpen: true,
      todo: baseTodo({ recurringGroupId: "group-1" }),
      todoColumns: [{ id: "column-1", name: "Inbox" }],
    });

    const deleteButton = wrapper.findAll("button").find(button => button.text() === "Delete");
    expect(deleteButton).toBeTruthy();
    await deleteButton!.trigger("click");
    await nextTick();

    expect(wrapper.text()).toContain("Delete Recurring Todo");
    expect(wrapper.emitted("close")).toBeUndefined();

    const confirmOverlay = wrapper.findAll(".fixed.inset-0")
      .find(el => el.text().includes("Delete Recurring Todo"));
    expect(confirmOverlay).toBeTruthy();
    const confirmCancel = confirmOverlay!.findAll("button").find(button => button.text() === "Cancel");
    expect(confirmCancel).toBeTruthy();
    (confirmCancel!.element as HTMLElement).focus();

    const overlay = wrapper.find(".fixed.inset-0");
    await overlay.trigger("keydown", { key: "Escape" });
    await nextTick();

    expect(wrapper.text()).not.toContain("Delete Recurring Todo");
    expect(wrapper.emitted("close")).toBeUndefined();

    await overlay.trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("moves focus into the dialog when it opens", async () => {
    const wrapper = await mountDialog({ isOpen: true, todo: null, todoColumns: [] });
    const panel = wrapper.find("[tabindex=\"-1\"]").element as HTMLElement;
    expect(panel.contains(document.activeElement)).toBe(true);
  });
});
