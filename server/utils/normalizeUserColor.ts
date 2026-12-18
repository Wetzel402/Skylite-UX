export function isValidUserColorInput(color: unknown): boolean {
  return color === undefined || color === null || typeof color === "string";
}

export function normalizeUserColor(color: string) {
  const trimmed = color.trim();
  const raw = trimmed.replace(/^#/, "");
  if (/^[0-9A-F]{3}$/i.test(raw)) {
    return `#${raw.split("").map(c => c + c).join("")}`;
  }
  if (/^[0-9A-F]{6}$/i.test(raw)) {
    return `#${raw}`;
  }
  return trimmed;
}
