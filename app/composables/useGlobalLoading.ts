import { getSlogan } from "~/types/global";

const globalState = {
  isLoading: ref(true),
  loadingMessage: ref(getSlogan()),
};

let loadingTimeoutId: ReturnType<typeof setTimeout> | null = null;

function clearLoadingTimeout() {
  if (loadingTimeoutId == null)
    return;
  clearTimeout(loadingTimeoutId);
  loadingTimeoutId = null;
}

function dismissLoadingOverlayDom() {
  if (!import.meta.client)
    return;
  for (const el of document.querySelectorAll<HTMLElement>(".appLoadingOverlay"))
    el.style.display = "none";
}

export function useGlobalLoading() {
  const setLoading = (loading: boolean) => {
    if (!loading) {
      clearLoadingTimeout();
      dismissLoadingOverlayDom();
    }
    globalState.isLoading.value = loading;
  };

  const setMessage = (message: string) => {
    globalState.loadingMessage.value = message;
  };

  const setLoadingState = (loading: boolean, message?: string) => {
    if (!loading) {
      clearLoadingTimeout();
      dismissLoadingOverlayDom();
    }
    globalState.isLoading.value = loading;
    if (message)
      globalState.loadingMessage.value = message;
  };

  const armLoadingTimeout = (ms: number) => {
    clearLoadingTimeout();
    loadingTimeoutId = setTimeout(() => {
      loadingTimeoutId = null;
      globalState.isLoading.value = false;
      dismissLoadingOverlayDom();
    }, ms);
  };

  return {
    isLoading: readonly(globalState.isLoading),
    loadingMessage: readonly(globalState.loadingMessage),

    armLoadingTimeout,
    clearLoadingTimeout,
    setLoading,
    setMessage,
    setLoadingState,
  };
}
