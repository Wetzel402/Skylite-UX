import {
  createSharedComposable,
  useMediaQuery,
  useMounted,
  useStorage,
} from "@vueuse/core";

import type { CalendarView } from "~/types/calendar";
import type { ClientPreferences, ResolvedNavigation } from "~/types/ui";

import { isCalendarView } from "~/types/calendar";
import { defaultClientPreferences, getFontStack, resolveNavigation } from "~/types/ui";

const STORAGE_KEY = "skylite-client-preferences";
const CALENDAR_VIEW_COOKIE = "skylite-calendar-view";
const MEAL_PLANNER_VIEW_COOKIE = "skylite-meal-planner-view";
const FULLSCREEN_DIALOG_CLASS = "w-full h-dvh pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]";

export const PREFERENCE_COOKIE_OPTIONS = {
  path: "/",
  sameSite: "lax" as const,
  maxAge: 60 * 60 * 24 * 365,
};

function createPreferencesStorage() {
  return useStorage<ClientPreferences>(
    STORAGE_KEY,
    defaultClientPreferences,
    undefined,
    {
      mergeDefaults: true,
      writeDefaults: false,
      initOnMounted: true,
    },
  );
}

const usePreferencesStorage = import.meta.client
  ? createSharedComposable(createPreferencesStorage)
  : createPreferencesStorage;

function createAppLayout() {
  const preferences = usePreferencesStorage();
  const isMounted = useMounted();
  const portraitQuery = useMediaQuery("(orientation: portrait)");
  const phoneQuery = useMediaQuery("(max-width: 639px)");
  const shortQuery = useMediaQuery("(max-height: 767px)");
  const phoneHeightQuery = useMediaQuery("(max-height: 499px)");
  const coarseQuery = useMediaQuery("(pointer: coarse)");
  const largeTabletQuery = useMediaQuery("(min-width: 700px) and (min-height: 700px)");
  const wideQuery = useMediaQuery("(min-width: 900px)");
  const isDockHidden = useState("dock-hidden", () => false);

  const isPortrait = computed(() => isMounted.value && portraitQuery.value);
  const isPhone = computed(() => isMounted.value && phoneQuery.value);
  const isShortScreen = computed(() => isMounted.value && shortQuery.value);
  const isWideScreen = computed(() => isMounted.value && wideQuery.value);
  const isPhoneDevice = computed(
    () => isMounted.value && coarseQuery.value && (phoneQuery.value || phoneHeightQuery.value),
  );
  const isLargeScreen = computed(
    () => isMounted.value && (!coarseQuery.value || largeTabletQuery.value),
  );
  const navigation = computed<ResolvedNavigation>(() =>
    isMounted.value
      ? resolveNavigation(preferences.value?.navigationLayout, isPortrait.value)
      : "sidebar",
  );
  const isDockAutoHide = computed(
    () => navigation.value === "dock" && isPhone.value,
  );
  const isWideLandscape = computed(() => !isPortrait.value && isWideScreen.value);
  const dialogBarClass = computed(() => isShortScreen.value ? "px-4 py-2" : "p-4");
  const pageHeaderClass = computed(() =>
    isShortScreen.value ? "px-2 py-2 sm:px-4" : "px-2 py-3 sm:px-4 sm:py-5",
  );

  function dialogPanelClass(widthClass: string) {
    if (isPhoneDevice.value)
      return FULLSCREEN_DIALOG_CLASS;
    const width = isWideLandscape.value ? "w-[min(56rem,calc(100vw-2rem))]" : widthClass;
    return `${width} max-h-[90dvh] rounded-lg border border-default shadow-lg`;
  }

  watch(isDockAutoHide, (enabled) => {
    if (!enabled)
      isDockHidden.value = false;
  });

  return {
    isPortrait,
    isPhone,
    isShortScreen,
    isLargeScreen,
    isWideLandscape,
    navigation,
    isDockAutoHide,
    isDockHidden,
    dialogPanelClass,
    fullscreenDialogClass: FULLSCREEN_DIALOG_CLASS,
    dialogBarClass,
    pageHeaderClass,
  };
}

export function readStoredClientPreferences(): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw)
      return null;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : null;
  }
  catch {
    return null;
  }
}

export function useViewPreferences() {
  const calendarViewCookie = useCookie<CalendarView | undefined>(CALENDAR_VIEW_COOKIE, PREFERENCE_COOKIE_OPTIONS);
  const mealPlannerViewCookie = useCookie<CalendarView | undefined>(MEAL_PLANNER_VIEW_COOKIE, PREFERENCE_COOKIE_OPTIONS);

  const calendarView = computed<CalendarView>(() =>
    isCalendarView(calendarViewCookie.value) ? calendarViewCookie.value : "week",
  );
  const mealPlannerView = computed<CalendarView>(() =>
    isCalendarView(mealPlannerViewCookie.value) ? mealPlannerViewCookie.value : "day",
  );

  function setCalendarView(view: CalendarView) {
    calendarViewCookie.value = view;
  }

  function setMealPlannerView(view: CalendarView) {
    mealPlannerViewCookie.value = view;
  }

  if (import.meta.client) {
    onMounted(() => {
      if (calendarViewCookie.value !== undefined && mealPlannerViewCookie.value !== undefined)
        return;

      const saved = readStoredClientPreferences();
      const savedCalendarView = saved?.calendarView;
      const savedMealPlannerView = saved?.mealPlannerView;
      if (calendarViewCookie.value === undefined && isCalendarView(savedCalendarView))
        calendarViewCookie.value = savedCalendarView;
      if (mealPlannerViewCookie.value === undefined && isCalendarView(savedMealPlannerView))
        mealPlannerViewCookie.value = savedMealPlannerView;
    });
  }

  return {
    calendarView,
    mealPlannerView,
    setCalendarView,
    setMealPlannerView,
  };
}

export function useClientPreferences() {
  const preferences = usePreferencesStorage();

  if (import.meta.client) {
    onMounted(() => {
      const saved = readStoredClientPreferences();
      if (!saved)
        return;
      preferences.value = {
        ...defaultClientPreferences,
        ...saved,
      };
    });
  }

  function updatePreferences(partial: Partial<ClientPreferences>) {
    preferences.value = { ...preferences.value, ...partial };
  }

  if (import.meta.client) {
    const colorMode = useColorMode();
    const resolved = computed(() => {
      const mode = preferences.value?.colorMode ?? "system";
      if (mode === "system") {
        return typeof window !== "undefined"
          && window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
      }
      return mode;
    });
    watch(
      resolved,
      (value) => {
        colorMode.preference = value;
      },
      { immediate: true },
    );
    const font = computed(
      () => preferences.value?.font ?? ("system" as const),
    );
    watch(
      font,
      (value) => {
        document.documentElement.style.setProperty(
          "--app-font-sans",
          getFontStack(value),
        );
      },
      { immediate: true },
    );
  }

  return {
    preferences,
    updatePreferences,
  };
}

export const useAppLayout = import.meta.client
  ? createSharedComposable(createAppLayout)
  : createAppLayout;
