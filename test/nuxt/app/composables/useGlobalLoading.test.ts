import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { useGlobalLoading } from "../../../../app/composables/useGlobalLoading";

describe("useGlobalLoading", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const { setLoading, setMessage, clearLoadingTimeout } = useGlobalLoading();
    clearLoadingTimeout();
    setLoading(true);
    setMessage("Loading...");
  });

  afterEach(() => {
    const { clearLoadingTimeout } = useGlobalLoading();
    clearLoadingTimeout();
    vi.useRealTimers();
  });

  it("should have loading state", () => {
    const { isLoading } = useGlobalLoading();
    expect(isLoading.value).toBe(true);
  });

  it("should have loading message", () => {
    const { loadingMessage } = useGlobalLoading();
    expect(typeof loadingMessage.value).toBe("string");
  });

  it("should set loading to false", () => {
    const { setLoading, isLoading } = useGlobalLoading();
    setLoading(false);
    expect(isLoading.value).toBe(false);
  });

  it("should set loading to true", () => {
    const { setLoading, isLoading } = useGlobalLoading();
    setLoading(false);
    setLoading(true);
    expect(isLoading.value).toBe(true);
  });

  it("should set message", () => {
    const { setMessage, loadingMessage } = useGlobalLoading();
    setMessage("Custom message");
    expect(loadingMessage.value).toBe("Custom message");
  });

  it("should set loading state and message together", () => {
    const { setLoadingState, isLoading, loadingMessage } = useGlobalLoading();
    setLoadingState(false, "Ready");
    expect(isLoading.value).toBe(false);
    expect(loadingMessage.value).toBe("Ready");
  });

  it("should set only loading when setLoadingState called without message", () => {
    const { setMessage, setLoadingState, isLoading, loadingMessage }
      = useGlobalLoading();
    setMessage("Initial");
    setLoadingState(true);
    expect(isLoading.value).toBe(true);
    expect(loadingMessage.value).toBe("Initial");
  });

  it("should clear loading when armed timeout elapses", () => {
    document.body.innerHTML = "<div class=\"appLoadingOverlay\"></div>";
    const { armLoadingTimeout, isLoading } = useGlobalLoading();
    armLoadingTimeout(8000);
    expect(isLoading.value).toBe(true);
    vi.advanceTimersByTime(7999);
    expect(isLoading.value).toBe(true);
    expect(document.querySelector<HTMLElement>(".appLoadingOverlay")?.style.display).not.toBe("none");
    vi.advanceTimersByTime(1);
    expect(isLoading.value).toBe(false);
    expect(document.querySelector<HTMLElement>(".appLoadingOverlay")?.style.display).toBe("none");
  });

  it("should cancel armed timeout when setLoading false", () => {
    const { armLoadingTimeout, setLoading, isLoading } = useGlobalLoading();
    armLoadingTimeout(8000);
    setLoading(false);
    expect(isLoading.value).toBe(false);
    setLoading(true);
    vi.advanceTimersByTime(8000);
    expect(isLoading.value).toBe(true);
  });

  it("should cancel armed timeout when clearLoadingTimeout called", () => {
    const { armLoadingTimeout, clearLoadingTimeout, isLoading } = useGlobalLoading();
    armLoadingTimeout(8000);
    clearLoadingTimeout();
    vi.advanceTimersByTime(8000);
    expect(isLoading.value).toBe(true);
  });

  it("should replace previous timeout when armed again", () => {
    const { armLoadingTimeout, isLoading } = useGlobalLoading();
    armLoadingTimeout(8000);
    vi.advanceTimersByTime(4000);
    armLoadingTimeout(8000);
    vi.advanceTimersByTime(4000);
    expect(isLoading.value).toBe(true);
    vi.advanceTimersByTime(4000);
    expect(isLoading.value).toBe(false);
  });
});
