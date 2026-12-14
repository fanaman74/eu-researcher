const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Brussels",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Brussels calendar date, independent of the server's time zone. */
export function brusselsDay(now = new Date()): string {
  return dayFormatter.format(now);
}

/** Add calendar days to a date-only value, including across clock changes. */
export function deadlineLimit(today: string): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 14);
  return date.toISOString().slice(0, 10);
}
