<script setup lang="ts">
import type {
  CreateShoppingListItemInput,
  ShoppingListItem,
} from "~/types/database";
import type { FormData } from "~/types/forms";
import type { DialogField } from "~/types/ui";

const props = defineProps<{
  isOpen: boolean;
  item?: ShoppingListItem | null;
  fields: DialogField[];
  integrationCapabilities?: string[];
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "save", item: CreateShoppingListItemInput): void;
  (e: "delete", itemId: string): void;
}>();

const { isWideLandscape, dialogPanelClass, dialogBarClass } = useAppLayout();

const formData = ref<FormData>({});
const error = ref<string | null>(null);

const panelClass = computed(() => dialogPanelClass("w-[min(425px,calc(100vw-1rem))]"));

const panelRef = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;
watch(panelRef, (panel) => {
  if (panel) {
    if (!panel.contains(document.activeElement)) {
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      panel.focus();
    }
  }
  else if (previousFocus?.isConnected) {
    previousFocus.focus();
    previousFocus = null;
  }
}, { flush: "post" });

const fields = computed(() => {
  return props.fields.map((field: DialogField) => ({
    ...field,
    disabled: !field.canEdit,
  }));
});

const canDelete = computed(() => {
  if (!props.integrationCapabilities)
    return true;

  return props.integrationCapabilities.includes("delete_items");
});

watch(
  () => [props.isOpen, props.item],
  ([isOpen, item]) => {
    if (isOpen) {
      resetForm();
      if (item && typeof item === "object") {
        props.fields.forEach((field) => {
          const fieldKey = field.key;
          const fieldValue = (item as ShoppingListItem)[
            fieldKey as keyof ShoppingListItem
          ];
          if (fieldValue !== undefined) {
            if (field.type === "number") {
              formData.value[fieldKey] = Number(fieldValue);
            }
            else {
              formData.value[fieldKey] = fieldValue ? String(fieldValue) : "";
            }
          }
        });
      }
    }
  },
  { immediate: true },
);

function initializeFormData() {
  const initialData: FormData = {};
  props.fields.forEach((field: DialogField) => {
    switch (field.type) {
      case "number":
        initialData[field.key] = 0;
        break;
      case "textarea":
      case "text":
      default:
        initialData[field.key] = "";
        break;
    }
  });
  formData.value = initialData;
}

function resetForm() {
  initializeFormData();
  error.value = null;
}

function handleSave() {
  const requiredField = props.fields.find(
    (f: DialogField) => f.required && f.canEdit,
  );
  if (requiredField && !formData.value[requiredField.key]?.toString().trim()) {
    error.value = `${requiredField.label} is required`;
    return;
  }

  const hasNameField = props.fields.some((f: DialogField) => f.key === "name");
  const keepItemName = !hasNameField
    && !!props.item?.name
    && props.item.notes !== props.item.name;

  const saveData: CreateShoppingListItemInput = {
    name:
      formData.value.name?.toString().trim()
      || (keepItemName ? props.item!.name : "")
      || formData.value.notes?.toString().trim()
      || "Unknown",
    quantity: Number(formData.value.quantity) || 0,
    unit: formData.value.unit?.toString().trim() || "",
    notes: formData.value.notes?.toString().trim() || "",
    food: formData.value.food?.toString().trim() || "",
    checked: false,
    order: 0,
    label: null,
  };

  emit("save", saveData);
  emit("close");
}

function handleDelete() {
  if (props.item?.id) {
    emit("delete", props.item.id);
  }
}
</script>

<template>
  <div
    v-if="isOpen"
    class="fixed inset-0 z-[100] flex items-center justify-center bg-black/50"
    @click="emit('close')"
    @keydown.esc="emit('close')"
  >
    <div
      ref="panelRef"
      class="flex flex-col overflow-hidden bg-default outline-none"
      :class="panelClass"
      tabindex="-1"
      @click.stop
    >
      <div
        class="shrink-0 flex items-center justify-between border-b border-default"
        :class="dialogBarClass"
      >
        <h3 class="text-base font-semibold leading-6">
          {{ item ? "Edit Item" : "Add Item" }}
        </h3>
        <UButton
          color="neutral"
          variant="ghost"
          icon="i-lucide-x"
          class="-my-1"
          aria-label="Close dialog"
          @click="emit('close')"
        />
      </div>

      <div
        class="flex-1 min-h-0 overflow-y-auto p-4"
        :class="isWideLandscape ? 'grid grid-cols-2 gap-6 items-start' : 'space-y-6'"
      >
        <div
          v-if="error"
          class="bg-error/10 text-error rounded-md px-3 py-2 text-sm"
          :class="{ 'col-span-2': isWideLandscape }"
        >
          {{ error }}
        </div>

        <template v-for="field in fields" :key="field.key">
          <div v-if="field.key === 'quantity'" class="min-w-0 flex gap-4">
            <div class="w-1/2 space-y-2">
              <label
                class="block text-sm font-medium text-highlighted flex items-center gap-1"
              >
                {{ field.label }}
                <UIcon
                  v-if="field.disabled"
                  name="i-lucide-lock"
                  class="h-3 w-3 text-muted"
                />
              </label>
              <UInput
                v-model.number="formData[field.key]"
                type="number"
                :min="field.min"
                :disabled="field.disabled"
                class="w-full"
                :ui="{ base: 'w-full' }"
              />
            </div>

            <div
              v-if="fields.find((f: DialogField) => f.key === 'unit')"
              class="w-1/2 space-y-2"
            >
              <label
                class="block text-sm font-medium text-highlighted flex items-center gap-1"
              >
                Unit
                <UIcon
                  v-if="
                    fields.find((f: DialogField) => f.key === 'unit')?.disabled
                  "
                  name="i-lucide-lock"
                  class="h-3 w-3 text-muted"
                />
              </label>
              <UInput
                v-model="formData.unit"
                :placeholder="
                  fields.find((f: DialogField) => f.key === 'unit')
                    ?.placeholder || 'Unit'
                "
                :disabled="
                  fields.find((f: DialogField) => f.key === 'unit')?.disabled
                "
                class="w-full"
                :ui="{ base: 'w-full' }"
              />
            </div>
          </div>

          <div v-else-if="field.key !== 'unit'" class="min-w-0 space-y-2">
            <label
              class="block text-sm font-medium text-highlighted flex items-center gap-1"
            >
              {{ field.label }}
              <UIcon
                v-if="field.disabled"
                name="i-lucide-lock"
                class="h-3 w-3 text-muted"
              />
            </label>

            <UInput
              v-if="field.type === 'text'"
              v-model="formData[field.key]"
              :placeholder="field.placeholder"
              :disabled="field.disabled"
              class="w-full"
              :ui="{ base: 'w-full' }"
            />

            <UInput
              v-else-if="field.type === 'number'"
              v-model.number="formData[field.key]"
              type="number"
              :min="field.min"
              :disabled="field.disabled"
              class="w-full"
              :ui="{ base: 'w-full' }"
            />

            <UTextarea
              v-else-if="field.type === 'textarea'"
              v-model="formData[field.key]"
              :placeholder="field.placeholder"
              :disabled="field.disabled"
              :rows="2"
              class="w-full"
              :ui="{ base: 'w-full' }"
            />
          </div>
        </template>
      </div>

      <div
        class="shrink-0 flex justify-between border-t border-default"
        :class="dialogBarClass"
      >
        <UButton
          v-if="item?.id && canDelete"
          color="error"
          variant="ghost"
          icon="i-lucide-trash"
          @click="handleDelete"
        >
          Delete
        </UButton>
        <div class="flex gap-2" :class="{ 'ml-auto': !item?.id || !canDelete }">
          <UButton
            color="neutral"
            variant="ghost"
            @click="emit('close')"
          >
            Cancel
          </UButton>
          <UButton color="primary" @click="handleSave">
            {{ item ? "Update Item" : "Add Item" }}
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>
