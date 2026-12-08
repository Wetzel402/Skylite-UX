type ApiError = {
  code?: number;
  message?: string;
  response?: {
    data?: unknown;
  };
};

export function isApiError(error: unknown): error is ApiError {
  return (
    typeof error === "object"
    && error !== null
    && ("code" in error || "message" in error || "response" in error)
  );
}

export function getFetchErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = error.data;
    if (typeof data === "object" && data !== null && "message" in data && typeof data.message === "string" && data.message)
      return data.message;
  }
  return fallback;
}

export function getErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error)
    return getFetchErrorMessage(error, fallback);
  return error instanceof Error && error.message ? error.message : fallback;
}
