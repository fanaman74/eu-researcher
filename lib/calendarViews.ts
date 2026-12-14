import type { CalendarEvent } from "./types";

export const CALENDAR_FILTERS = [
  { value: "all", label: "Everything" },
  { value: "due", label: "Closing within 14 days" },
  { value: "deadlines", label: "All consultation deadlines" },
  { value: "adoptions", label: "Planned adoptions" },
  { value: "plenary", label: "Plenary sittings" },
] as const;

export type CalendarFilter = (typeof CALENDAR_FILTERS)[number]["value"];

export interface CalendarData {
  events: CalendarEvent[];
  deadlineThrough: string;
  pipelineWarning: string | null;
  plenaryWarnings: string[];
}

export function calendarFilter(value: string | null): CalendarFilter {
  return CALENDAR_FILTERS.find((option) => option.value === value)?.value ?? "all";
}

export function isSittingDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

/** Match the on-screen selection, home count and Outlook export. */
export function calendarView(data: CalendarData, filter: CalendarFilter) {
  const events = data.events.filter((event) => {
    switch (filter) {
      case "due": return event.kind === "Consultation deadline" && event.date <= data.deadlineThrough;
      case "deadlines": return event.kind === "Consultation deadline";
      case "adoptions": return event.kind === "Planned adoption";
      case "plenary": return event.kind === "Plenary sitting";
      case "all": return true;
    }
  });
  const gaps: string[] = [];
  if (filter !== "plenary" && data.pipelineWarning) gaps.push(data.pipelineWarning);
  if (filter === "all" || filter === "plenary") gaps.push(...data.plenaryWarnings);
  return { events, gaps };
}
