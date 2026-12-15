export function normalizeUserColor(color: string) {
  const raw = color.replace("#", "");
  if (/^[0-9A-F]{3}$/i.test(raw)) {
    return `#${raw.split("").map(c => c + c).join("")}`;
  }
  return color;
}
