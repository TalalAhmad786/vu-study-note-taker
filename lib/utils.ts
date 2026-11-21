export { cn } from "cn"

// Whole days from today until a YYYY-MM-DD date (negative once it has passed); null without a date.
export function daysUntil(date: string | null) {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  const today = new Date();
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000);
}
