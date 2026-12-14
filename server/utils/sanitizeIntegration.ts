import type { Prisma } from "@prisma/client";

import {
  removeMissingUsersFromSettings as removeMissingUsersFromSettingsShared,
  removeUserFromSettings as removeUserFromSettingsShared,
} from "../../shared/sanitizeIntegration";

export function removeUserFromSettings(
  settings: unknown,
  userId: string,
): Prisma.InputJsonObject | null {
  return removeUserFromSettingsShared(settings, userId) as Prisma.InputJsonObject | null;
}

export function removeMissingUsersFromSettings(
  settings: unknown,
  existingUserIds: ReadonlySet<string>,
): Prisma.InputJsonObject | null {
  return removeMissingUsersFromSettingsShared(settings, existingUserIds) as Prisma.InputJsonObject | null;
}
