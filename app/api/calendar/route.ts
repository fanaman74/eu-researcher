// Regulatory calendar (JSON, or iCalendar with ?format=ics). See lib/calendar.ts.
import { NextResponse } from "next/server";
import { getSittingAgenda, listCalendar, toIcs } from "@/lib/calendar";
import { calendarFilter, calendarView } from "@/lib/calendarViews";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const sitting = params.get("sitting");
    if (sitting) {
      const agenda = await getSittingAgenda(sitting);
      if (!agenda) return NextResponse.json({ error: "Unknown sitting." }, { status: 404 });
      return NextResponse.json({ agenda });
    }
    const exportIcs = params.get("format") === "ics";
    const home = !exportIcs && params.get("view") === "home";
    const filter = home ? "all" : calendarFilter(params.get("filter"));
    const data = await listCalendar(filter);
    const { events, gaps } = calendarView(data, filter);
    if (exportIcs) {
      if (gaps.length && !events.length) return NextResponse.json({ error: "Calendar coverage is incomplete.", gaps }, { status: 503 });
      return new NextResponse(toIcs(events), {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": `attachment; filename="eu-regulatory-calendar${gaps.length ? "-partial" : ""}.ics"`,
        },
      });
    }
    if (home) {
      const dates = events.filter((e) => e.kind !== "Planned adoption").slice(0, 6);
      const deadlineCount = data.pipelineWarning ? null : calendarView(data, "due").events.length;
      return NextResponse.json({ events: dates, gaps, deadlineCount });
    }
    return NextResponse.json({ ...data, events, gaps });
  } catch (error) {
    console.error("Calendar Route Error:", error);
    return NextResponse.json({ error: "Failed to build the calendar." }, { status: 502 });
  }
}
