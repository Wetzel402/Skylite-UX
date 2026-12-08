const STABLE_DATE_STEP_MS = 5 * 60 * 1000;

let updatesScheduled = false;

export function msUntilNextStep(now: Date, stepMs = STABLE_DATE_STEP_MS): number {
  return stepMs - (now.getTime() % stepMs);
}

export function useStableDate() {
  const stableDate = useState<Date>("global-stable-date", () => new Date());

  const getStableDate = () => stableDate.value;

  const parseStableDate = (
    dateInput: string | Date | null | undefined,
    fallback?: Date,
  ): Date => {
    if (dateInput == null || dateInput === "")
      return fallback || stableDate.value;
    const parsed = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(parsed.getTime()))
      return fallback || stableDate.value;
    return parsed;
  };

  const tryParseStableDate = (
    dateInput: string | Date | null | undefined,
  ): Date | null => {
    if (dateInput == null || dateInput === "")
      return null;
    const parsed = dateInput instanceof Date ? dateInput : new Date(dateInput);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  };

  if (import.meta.client && !updatesScheduled) {
    updatesScheduled = true;
    const scheduleNextUpdate = () => {
      setTimeout(() => {
        stableDate.value = new Date();
        scheduleNextUpdate();
      }, msUntilNextStep(new Date()));
    };
    scheduleNextUpdate();
  }

  return {
    stableDate,
    getStableDate,
    parseStableDate,
    tryParseStableDate,
  };
}
