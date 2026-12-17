import { consola } from "consola";

import type {
  CreateShoppingListItemInput,
  ShoppingList,
  ShoppingListItem,
  ShoppingListWithItemsAndCount,
  UpdateShoppingListItemInput,
} from "~/types/database";
import type { ShoppingIntegrationCapabilities } from "~/types/integrations";

import { useIntegrations } from "./useIntegrations";
import { useSyncManager } from "./useSyncManager";

const itemMutationGenerations = new Map<string, number>();
let itemMutationTokenSeq = 0;
const recoveredShoppingCacheErrors = new WeakSet<object>();

function defaultReconcileCachedLists(
  lists: ShoppingList[],
  requestedItemId: string,
  result: ShoppingListItem,
): ShoppingList[] {
  return lists.map((list) => {
    const items = list.items;
    if (!items?.length)
      return list;

    const index = items.findIndex(item => item.id === requestedItemId);
    if (index < 0 || result.id !== requestedItemId)
      return list;

    const nextItems = [...items];
    const current = nextItems[index];
    if (current)
      nextItems[index] = { ...current, ...result };
    return {
      ...list,
      items: nextItems,
      _count: {
        ...list._count,
        items: nextItems.length,
      },
    };
  });
}

function itemMutationKey(integrationId: string, itemId: string) {
  return `${integrationId}:${itemId}`;
}

function nextItemMutationGeneration(integrationId: string, itemId: string) {
  const key = itemMutationKey(integrationId, itemId);
  const token = ++itemMutationTokenSeq;
  itemMutationGenerations.set(key, token);
  return token;
}

function isCurrentItemMutation(integrationId: string, itemId: string, token: number) {
  return itemMutationGenerations.get(itemMutationKey(integrationId, itemId)) === token;
}

function releaseItemMutation(integrationId: string, itemId: string, token: number) {
  const key = itemMutationKey(integrationId, itemId);
  if (itemMutationGenerations.get(key) === token)
    itemMutationGenerations.delete(key);
}

function markShoppingCacheRecovered(error: unknown) {
  if (error && typeof error === "object")
    recoveredShoppingCacheErrors.add(error);
}

function withUpdatedItemCount(list: ShoppingList, items: ShoppingListItem[]) {
  return {
    ...list,
    items,
    _count: list._count
      ? { ...list._count, items: items.length }
      : undefined,
  };
}

function asShoppingCache(lists: readonly ShoppingList[] | readonly ShoppingListWithItemsAndCount[]) {
  return lists as unknown as ShoppingListWithItemsAndCount[];
}

function patchItemInLists(
  lists: ShoppingList[],
  itemId: string,
  patch: Partial<ShoppingListItem>,
) {
  let found = false;
  const next = lists.map((list) => {
    if (!list.items?.length)
      return list;
    const itemIndex = list.items.findIndex(item => item.id === itemId);
    if (itemIndex < 0)
      return list;
    found = true;
    const current = list.items[itemIndex];
    if (!current)
      return list;
    const nextItems = [...list.items];
    nextItems[itemIndex] = { ...current, ...patch };
    return { ...list, items: nextItems };
  });
  return found ? next : null;
}

function appendItemToList(
  lists: ShoppingList[],
  listId: string,
  item: ShoppingListItem,
) {
  return lists.map((list) => {
    if (list.id !== listId)
      return list;
    const currentItems = list.items || [];
    return withUpdatedItemCount(list, [...currentItems, item]);
  });
}

function replaceTempItemInList(
  lists: ShoppingList[],
  listId: string,
  tempItemId: string | null,
  createdItem: ShoppingListItem,
) {
  return lists.map((list) => {
    if (list.id !== listId)
      return list;
    const updatedItems = (list.items || []).filter(item => item.id !== tempItemId);
    const existingIndex = updatedItems.findIndex(item => item.id === createdItem.id);
    if (existingIndex !== -1)
      updatedItems[existingIndex] = createdItem;
    else
      updatedItems.push(createdItem);
    return withUpdatedItemCount(list, updatedItems);
  });
}

function clearCheckedItemsInList(lists: ShoppingList[], listId: string) {
  const target = lists.find(list => list.id === listId);
  if (!target?.items)
    return null;

  const completedItemIds = target.items
    .filter(item => item.checked)
    .map(item => item.id);
  const updatedItems = target.items.filter(item => !item.checked);
  const next = lists.map((list) => {
    if (list.id !== listId)
      return list;
    return withUpdatedItemCount(list, updatedItems);
  });
  return { next, completedItemIds };
}

function isShoppingCacheRecovered(error: unknown) {
  return Boolean(error && typeof error === "object" && recoveredShoppingCacheErrors.has(error));
}

export function restoreShoppingItemFields(
  current: ShoppingListItem,
  previous: ShoppingListItem,
  fields: readonly (keyof ShoppingListItem)[],
) {
  if (!fields.length)
    return current;
  return {
    ...current,
    ...Object.fromEntries(fields.map(field => [field, previous[field]])),
  };
}

export function shoppingItemFieldsFromUpdate(updates: UpdateShoppingListItemInput) {
  const fields: (keyof ShoppingListItem)[] = [];
  if (updates.name !== undefined)
    fields.push("name");
  if (updates.notes !== undefined)
    fields.push("notes");
  if (updates.quantity !== undefined)
    fields.push("quantity");
  if (updates.unit !== undefined)
    fields.push("unit");
  if (updates.checked !== undefined)
    fields.push("checked");
  if (updates.order !== undefined)
    fields.push("order");
  if (updates.label !== undefined)
    fields.push("label");
  if (updates.food !== undefined)
    fields.push("food");
  return fields;
}

export function removeTemporaryShoppingItem(
  lists: ShoppingList[],
  listId: string,
  tempItemId: string,
) {
  return lists.map((list) => {
    if (list.id !== listId || !list.items?.some(item => item.id === tempItemId))
      return list;
    return withUpdatedItemCount(
      list,
      list.items.filter(item => item.id !== tempItemId),
    );
  });
}

export function restoreClearedShoppingItems(
  currentLists: ShoppingList[],
  previousLists: ShoppingList[],
  listId: string,
  clearedItemIds: readonly string[],
) {
  if (!clearedItemIds.length)
    return currentLists;

  const clearedIdSet = new Set(clearedItemIds);
  const previousList = previousLists.find(list => list.id === listId);
  const previousItems = previousList?.items ?? [];
  if (!previousItems.length)
    return currentLists;

  return currentLists.map((list) => {
    if (list.id !== listId)
      return list;

    const currentItems = list.items ?? [];
    const currentById = new Map(currentItems.map(item => [item.id, item]));
    const nextItems: ShoppingListItem[] = [];
    const usedIds = new Set<string>();

    for (const previousItem of previousItems) {
      const currentItem = currentById.get(previousItem.id);
      if (currentItem) {
        nextItems.push(currentItem);
        usedIds.add(currentItem.id);
        continue;
      }
      if (clearedIdSet.has(previousItem.id)) {
        nextItems.push(previousItem);
        usedIds.add(previousItem.id);
      }
    }

    for (const item of currentItems) {
      if (!usedIds.has(item.id))
        nextItems.push(item);
    }

    return withUpdatedItemCount(list, nextItems);
  });
}

export function useShoppingIntegrations() {
  const {
    getService,
    getIntegrationLabel,
    getIntegrationsByType,
  } = useIntegrations();
  const { getCachedIntegrationData, setCachedIntegrationData, triggerImmediateSync } = useSyncManager();

  const shoppingIntegrations = computed(() => getIntegrationsByType("shopping"));

  const allShoppingLists = computed(() => {
    const lists: (ShoppingList & {
      source: "integration";
      integrationId?: string;
      integrationName?: string;
    })[] = [];

    shoppingIntegrations.value.forEach((integration) => {
      try {
        const integrationLists = getCachedIntegrationData(
          "shopping",
          integration.id,
        ) as ShoppingList[];
        if (integrationLists && Array.isArray(integrationLists)) {
          const listsWithIntegration = integrationLists.map(
            (list: ShoppingList) => ({
              ...list,
              source: "integration" as const,
              integrationId: integration.id,
              integrationName: integration.name || "Unknown",
            }),
          );
          lists.push(...listsWithIntegration);
        }
      }
      catch (error) {
        consola.warn(
          `Use Shopping Integrations: Failed to get shopping lists for integration ${getIntegrationLabel(integration.id)}:`,
          error,
        );
      }
    });

    return lists;
  });

  const getShoppingService = (integrationId: string) => {
    const service = getService(integrationId);
    if (!service)
      throw new Error(`Integration service not found for ${integrationId}`);
    return service as unknown as ShoppingIntegrationCapabilities;
  };

  const getShoppingListsCache = (integrationId: string) => {
    const lists = getCachedIntegrationData(
      "shopping",
      integrationId,
    ) as ShoppingList[] | null;
    if (!lists || !Array.isArray(lists))
      return null;
    return lists;
  };

  const setShoppingListsCache = (
    integrationId: string,
    lists: readonly ShoppingList[] | readonly ShoppingListWithItemsAndCount[],
  ) => {
    setCachedIntegrationData("shopping", integrationId, asShoppingCache(lists));
  };

  const restoreOptimisticIntegrationItem = (
    previousLists: ShoppingList[],
    integrationId: string,
    itemId: string,
    isStillOurOptimistic: (current: ShoppingListItem) => boolean,
    fields: readonly (keyof ShoppingListItem)[],
  ) => {
    let previousItem: ShoppingListItem | undefined;
    let previousListId: string | undefined;
    for (const list of previousLists) {
      const item = list.items?.find(entry => entry.id === itemId);
      if (!item)
        continue;
      previousItem = item;
      previousListId = list.id;
      break;
    }
    if (!previousItem || !previousListId) {
      setShoppingListsCache(integrationId, previousLists);
      return;
    }

    const currentLists = getShoppingListsCache(integrationId);
    if (!currentLists) {
      setShoppingListsCache(integrationId, previousLists);
      return;
    }

    const restoredItem = previousItem;
    const restoredListId = previousListId;
    const updatedLists = currentLists.map((list) => {
      if (list.id !== restoredListId || !list.items)
        return list;
      const itemIndex = list.items.findIndex(entry => entry.id === itemId);
      if (itemIndex === -1)
        return list;
      const currentItem = list.items[itemIndex];
      if (!currentItem || !isStillOurOptimistic(currentItem))
        return list;
      const nextItems = [...list.items];
      nextItems[itemIndex] = restoreShoppingItemFields(currentItem, restoredItem, fields);
      return { ...list, items: nextItems };
    });
    setShoppingListsCache(integrationId, updatedLists);
  };

  const reconcileCachedShoppingItem = (
    integrationId: string,
    requestedItemId: string,
    result: ShoppingListItem,
  ) => {
    const lists = getShoppingListsCache(integrationId);
    if (!lists)
      return;

    const service = getService(integrationId) as unknown as ShoppingIntegrationCapabilities | null;
    const nextLists = service?.reconcileCachedLists?.(lists, requestedItemId, result)
      ?? defaultReconcileCachedLists(lists, requestedItemId, result);
    const changed = nextLists.length !== lists.length
      || nextLists.some((list, index) => list !== lists[index]);

    if (changed)
      setShoppingListsCache(integrationId, nextLists);
  };

  const syncInBackground = (integrationId: string) => {
    triggerImmediateSync(integrationId).catch((err) => {
      consola.warn(
        `Use Shopping Integrations: Background sync failed for integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
    });
  };

  const refreshShoppingLists = async (integrationId: string) => {
    const service = getShoppingService(integrationId);
    const lists = await service.getShoppingLists();
    setShoppingListsCache(integrationId, lists);
  };

  const addItemToList = async (
    integrationId: string,
    listId: string,
    itemData: CreateShoppingListItemInput,
  ): Promise<ShoppingListItem> => {
    const service = getShoppingService(integrationId);

    try {
      const item = await service.addItemToList?.(listId, {
        name: itemData.name || itemData.notes || "Unknown",
        quantity: itemData.quantity ?? 0,
        unit: itemData.unit || null,
        notes: itemData.notes || null,
        checked: false,
        order: 0,
        label: null,
        food: null,
      });

      if (!item) {
        throw new Error("Failed to add item to list");
      }
      syncInBackground(integrationId);
      return item;
    }
    catch (err) {
      consola.error(
        `Use Shopping Integrations: Error adding item to list ${listId} in integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
      throw err;
    }
  };

  const updateShoppingListItem = async (
    integrationId: string,
    itemId: string,
    updates: UpdateShoppingListItemInput,
  ): Promise<ShoppingListItem> => {
    const service = getShoppingService(integrationId);
    const token = nextItemMutationGeneration(integrationId, itemId);

    try {
      const updatedItem = await service.updateShoppingListItem?.(itemId, updates);

      if (!updatedItem) {
        throw new Error(
          "Service does not support updating shopping list items",
        );
      }
      if (isCurrentItemMutation(integrationId, itemId, token))
        reconcileCachedShoppingItem(integrationId, itemId, updatedItem);
      syncInBackground(integrationId);
      return updatedItem;
    }
    catch (err) {
      if (isCurrentItemMutation(integrationId, itemId, token)) {
        try {
          await refreshShoppingLists(integrationId);
          markShoppingCacheRecovered(err);
        }
        catch (refreshErr) {
          consola.warn(
            `Use Shopping Integrations: Failed to refresh shopping lists after update error for ${getIntegrationLabel(integrationId)}:`,
            refreshErr,
          );
        }
      }
      consola.error(
        `Use Shopping Integrations: Error updating item ${itemId} in integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
      throw err;
    }
    finally {
      releaseItemMutation(integrationId, itemId, token);
    }
  };

  const toggleItem = async (
    integrationId: string,
    itemId: string,
    checked: boolean,
  ): Promise<ShoppingListItem | void> => {
    const service = getShoppingService(integrationId);
    const token = nextItemMutationGeneration(integrationId, itemId);

    try {
      const updatedItem = await service.toggleItem?.(itemId, checked);
      if (updatedItem && isCurrentItemMutation(integrationId, itemId, token))
        reconcileCachedShoppingItem(integrationId, itemId, updatedItem);
      syncInBackground(integrationId);
      return updatedItem;
    }
    catch (err) {
      if (isCurrentItemMutation(integrationId, itemId, token)) {
        try {
          await refreshShoppingLists(integrationId);
          markShoppingCacheRecovered(err);
        }
        catch (refreshErr) {
          consola.warn(
            `Use Shopping Integrations: Failed to refresh shopping lists after toggle error for ${getIntegrationLabel(integrationId)}:`,
            refreshErr,
          );
        }
      }
      consola.error(
        `Use Shopping Integrations: Error toggling item ${itemId} in integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
      throw err;
    }
    finally {
      releaseItemMutation(integrationId, itemId, token);
    }
  };

  const clearCompletedItems = async (
    integrationId: string,
    listId: string,
    completedItemIds?: string[],
  ): Promise<void> => {
    const service = getShoppingService(integrationId);

    try {
      let itemsToDelete: string[] = [];

      if (completedItemIds && completedItemIds.length > 0) {
        itemsToDelete = completedItemIds;
      }
      else {
        const lists = getShoppingListsCache(integrationId);
        const targetList = lists?.find(list => list.id === listId);

        if (!targetList || !targetList.items) {
          throw new Error(`List ${listId} not found or has no items`);
        }

        itemsToDelete = targetList.items
          .filter(item => item.checked)
          .map(item => item.id);
      }

      if (itemsToDelete.length === 0) {
        consola.warn(
          `Use Shopping Integrations: No completed items to clear from list ${listId}`,
        );
        return;
      }

      await service.deleteShoppingListItems?.(itemsToDelete);
      syncInBackground(integrationId);
    }
    catch (err) {
      consola.error(
        `Use Shopping Integrations: Error clearing completed items from list ${listId} in integration ${getIntegrationLabel(integrationId)}:`,
        err,
      );
      throw err;
    }
  };

  const updateItemOptimistically = async (
    integrationId: string,
    itemId: string,
    itemData: CreateShoppingListItemInput,
  ) => {
    const lists = getShoppingListsCache(integrationId);
    const previousLists = lists ? [...lists] : [];
    const previousItem = previousLists
      .flatMap(list => list.items ?? [])
      .find(item => item.id === itemId);

    if (lists) {
      const patch = {
        name: itemData.name || previousItem?.name || "",
        notes: itemData.notes !== undefined ? itemData.notes : previousItem?.notes ?? null,
        quantity: itemData.quantity !== undefined ? itemData.quantity : previousItem?.quantity ?? 1,
        unit: itemData.unit !== undefined ? itemData.unit : previousItem?.unit ?? null,
      };
      const next = patchItemInLists(lists, itemId, patch);
      if (next)
        setShoppingListsCache(integrationId, next);
    }

    try {
      await updateShoppingListItem(integrationId, itemId, itemData);
    }
    catch (error) {
      if (!isShoppingCacheRecovered(error) && previousLists.length > 0) {
        restoreOptimisticIntegrationItem(
          previousLists,
          integrationId,
          itemId,
          (current) => {
            if (!previousItem)
              return true;
            const expectedName = itemData.name || previousItem.name;
            const expectedNotes = itemData.notes !== undefined ? itemData.notes : previousItem.notes;
            const expectedQuantity = itemData.quantity !== undefined ? itemData.quantity : previousItem.quantity;
            const expectedUnit = itemData.unit !== undefined ? itemData.unit : previousItem.unit;
            return current.name === expectedName
              && current.notes === expectedNotes
              && current.quantity === expectedQuantity
              && current.unit === expectedUnit;
          },
          shoppingItemFieldsFromUpdate(itemData),
        );
      }
      throw error;
    }
  };

  const addItemOptimistically = async (
    integrationId: string,
    listId: string,
    itemData: CreateShoppingListItemInput,
  ) => {
    const lists = getShoppingListsCache(integrationId);
    let tempItemId: string | null = null;

    if (lists) {
      const newItem = {
        id: `temp-${Date.now()}`,
        name: itemData.name || "",
        checked: false,
        order: 0,
        notes: itemData.notes || null,
        quantity: itemData.quantity || 1,
        unit: itemData.unit || null,
        label: null,
        food: null,
        source: "integration" as const,
        integrationId,
      };
      tempItemId = newItem.id;
      setShoppingListsCache(integrationId, appendItemToList(lists, listId, newItem));
    }

    try {
      const createdItem = await addItemToList(integrationId, listId, itemData);
      const freshLists = getShoppingListsCache(integrationId);
      if (freshLists) {
        const reconciledItem = {
          ...createdItem,
          source: "integration" as const,
          integrationId,
        };
        setShoppingListsCache(
          integrationId,
          replaceTempItemInList(freshLists, listId, tempItemId, reconciledItem),
        );
      }
      return createdItem;
    }
    catch (error) {
      if (tempItemId) {
        const currentLists = getShoppingListsCache(integrationId);
        if (currentLists) {
          setShoppingListsCache(
            integrationId,
            removeTemporaryShoppingItem(currentLists, listId, tempItemId),
          );
        }
      }
      throw error;
    }
  };

  const toggleItemOptimistically = async (
    integrationId: string,
    itemId: string,
    checked: boolean,
  ) => {
    const lists = getShoppingListsCache(integrationId);
    const previousLists = lists ? [...lists] : [];

    if (lists) {
      const next = patchItemInLists(lists, itemId, { checked });
      if (next)
        setShoppingListsCache(integrationId, next);
    }

    try {
      await toggleItem(integrationId, itemId, checked);
    }
    catch (error) {
      if (!isShoppingCacheRecovered(error) && previousLists.length > 0) {
        restoreOptimisticIntegrationItem(
          previousLists,
          integrationId,
          itemId,
          current => current.checked === checked,
          ["checked"],
        );
      }
      throw error;
    }
  };

  const clearCompletedOptimistically = async (
    integrationId: string,
    listId: string,
  ) => {
    const lists = getShoppingListsCache(integrationId);
    const previousLists = lists ? [...lists] : [];
    let completedItemIds: string[] = [];

    if (lists) {
      const cleared = clearCheckedItemsInList(lists, listId);
      if (cleared) {
        completedItemIds = cleared.completedItemIds;
        setShoppingListsCache(integrationId, cleared.next);
      }
    }

    try {
      await clearCompletedItems(integrationId, listId, completedItemIds);
    }
    catch (error) {
      if (completedItemIds.length > 0 && previousLists.length > 0) {
        const currentLists = getShoppingListsCache(integrationId);
        if (currentLists) {
          setShoppingListsCache(
            integrationId,
            restoreClearedShoppingItems(
              currentLists,
              previousLists,
              listId,
              completedItemIds,
            ),
          );
        }
      }
      throw error;
    }
  };

  return {
    shoppingLists: readonly(allShoppingLists),
    shoppingIntegrations: readonly(shoppingIntegrations),

    addItemToList,
    updateShoppingListItem,
    toggleItem,
    clearCompletedItems,
    updateItemOptimistically,
    addItemOptimistically,
    toggleItemOptimistically,
    clearCompletedOptimistically,
  };
}
