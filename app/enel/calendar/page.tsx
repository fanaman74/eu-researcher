"use client";

import React, { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { Badge, Button, ButtonLink, Card, Disclosure, EmptyState, ExternalLink, Loadable, Loading, Notice, Page, Segmented, SourceNote, formatDate, plural, useApi } from "@/components/ui";
import type { AgendaPart } from "@/lib/calendar";
import { CALENDAR_FILTERS, calendarFilter, calendarView, isSittingDate, type CalendarData } from "@/lib/calendarViews";
import type { CalendarEvent } from "@/lib/types";

const TONES: Record<CalendarEvent["kind"], "success" | "info" | "neutral"> = {
  "Consultation deadline": "success",
  "Planned adoption": "info",
  "Plenary sitting": "neutral",
};

const monthLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** The sitting's draft agenda, fetched only when the reader opens it. */
function Agenda({ date }: { date: string }) {
  const { data, loading, error, reload } = useApi<{ agenda: { parts: AgendaPart[]; agendaUrl: string } }>(`/api/calendar?sitting=${date}`);
  if (loading) return <p className="text-sm text-muted" role="status">Loading the agenda…</p>;
  if (error || !data) {
    return (
      <p className="text-sm text-danger" role="alert">
        The agenda could not be loaded. <button type="button" onClick={reload} className="underline">Try again</button>
      </p>
    );
  }
  const { parts, agendaUrl } = data.agenda;
  const energy = parts.flatMap((p) => p.items).filter((i) => i.energy).length;
  if (parts.length === 0) {
    return (
      <p className="text-sm text-muted">
        No agenda published yet. The Parliament usually fills it in during the two weeks before the sitting. <ExternalLink href={agendaUrl}>Official agenda page</ExternalLink>
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        {energy > 0 ? `${energy} energy-related ${energy === 1 ? "item" : "items"} on the draft agenda.` : "No energy-related items on the draft agenda so far."}
      </p>
      {parts.map((p, n) => (
        <div key={`${p.time}-${p.label}-${n}`}>
          <h4 className="text-sm font-semibold text-fg">{p.time && <span className="tabular-nums">{p.time} · </span>}{p.label}</h4>
          <ul className="mt-1 space-y-1">
            {p.items.map((i, k) => (
              <li key={k} className="text-sm text-fg flex flex-wrap items-baseline gap-x-2">
                <span className="text-subtle w-14 shrink-0">{i.kind}</span>
                <span className="flex-1 min-w-48">{i.title}</span>
                {i.energy && <Badge tone="warning">Energy-related</Badge>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-sm"><ExternalLink href={agendaUrl}>Official agenda</ExternalLink></p>
    </div>
  );
}

function SittingRow({ e }: { e: CalendarEvent }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-sm text-fg">
        Plenary sitting{e.place && <> in <strong className="font-semibold">{e.place}</strong></>}
        {e.start && <span className="text-muted"> · starts {e.start}</span>}
      </p>
      <Disclosure label="Show agenda" onToggle={(event) => setOpen(event.currentTarget.open)}>
        {open && <Agenda date={e.date} />}
      </Disclosure>
    </div>
  );
}

export default function CalendarPage() {
  return (
    <Suspense fallback={<Page><Loading message="Opening the calendar…" /></Page>}>
      <CalendarContent />
    </Suspense>
  );
}

function CalendarContent() {
  const router = useRouter();
  const params = useSearchParams();
  const filter = calendarFilter(params.get("filter"));
  const date = params.get("sitting");
  const sitting = isSittingDate(date) ? date : null;
  const { data, loading, error, reload } = useApi<CalendarData>(sitting ? null : "/api/calendar");

  if (sitting) {
    return (
      <Page title="Plenary agenda" description="European Parliament · Draft agenda" actions={
        <ButtonLink href="/enel/calendar"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Full calendar</ButtonLink>
      }>
        <Card title={formatDate(sitting)}><Agenda date={sitting} /></Card>
        <SourceNote>Source: European Parliament Open Data. Energy-related items are identified by keywords in their titles.</SourceNote>
      </Page>
    );
  }

  const { events, gaps } = data ? calendarView(data, filter) : { events: [], gaps: [] };
  const months = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const key = e.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key)!.push(e);
  }

  return (
    <Page
      actions={
        events.length > 0 && (
          <ButtonLink href={`/api/calendar?format=ics&filter=${filter}`} download variant="primary">
            <Download className="w-4 h-4" aria-hidden="true" /> {gaps.length ? "Export available dates" : "Add to Outlook"} (.ics)
          </ButtonLink>
        )
      }
    >
      <Segmented label="Show" options={[...CALENDAR_FILTERS]} value={filter} onChange={(value) => {
        router.replace(value === "all" ? "/enel/calendar" : `/enel/calendar?filter=${value}`, { scroll: false });
      }} />

      <Loadable loading={loading} error={error} onRetry={reload} message="Building the calendar…">
        <div className="space-y-4">
          {gaps.length > 0 && (
            <Notice tone="warning">
              {gaps.map((g) => <p key={g}>{g}</p>)}
              <Button className="mt-2" size="sm" onClick={reload}>Check again</Button>
            </Notice>
          )}
          {events.length > 0 && <p role="status" className="text-sm text-muted">
            Showing {plural(events.length, "event")}{filter === "due" && data ? ` through ${formatDate(data.deadlineThrough)}` : ""}. The Outlook file includes the dates shown here.
          </p>}
          {events.length === 0 && gaps.length === 0 && (
            <EmptyState title={filter === "due" ? "No consultations closing within 14 days" : "Nothing scheduled"}
              action={filter !== "all" && <ButtonLink href="/enel/calendar" size="sm">Show everything</ButtonLink>} />
          )}
          {[...months.entries()].map(([key, list]) => (
            <Card key={key} title={monthLabel(`${key}-01`)}>
              <ul className="divide-y divide-line">
                {list.map((e, n) => (
                  <li key={`${e.date}-${e.kind}-${n}`} className="py-3 first:pt-0 last:pb-0 grid grid-cols-1 sm:grid-cols-[8rem_13rem_1fr] gap-1 sm:gap-4 items-baseline">
                    <span className="text-sm font-semibold tabular-nums text-fg">{dayLabel(e.date)}</span>
                    <span><Badge tone={TONES[e.kind]}>{e.kind}</Badge></span>
                    {e.kind === "Plenary sitting" ? (
                      <SittingRow e={e} />
                    ) : (
                      <a href={e.url} target="_blank" rel="noopener noreferrer" className="text-sm text-fg hover:text-link hover:underline">{e.title}</a>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </Loadable>

      <SourceNote>
        Sources: Have Your Say (deadlines and planned quarters) and the European Parliament Open Data Portal (plenary sittings). The Commission plans by
        quarter, not by date, so a planned adoption appears on the last day of its quarter. Plenary agendas are drafts that the Parliament fills in shortly before each sitting; “energy-related” is a keyword match on the item title. Not included: Parliament committee meetings (not in the
        Parliament&apos;s data service), the Council calendar (refuses automated access) and transposition deadlines (the source gives conflicting dates).
        The Outlook file is a snapshot; download it again to pick up changes.
      </SourceNote>
    </Page>
  );
}
