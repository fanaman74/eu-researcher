import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as calendar } from "@/app/api/calendar/route";
import { GET as changes } from "@/app/api/changes/route";
import { GET as dossiers } from "@/app/api/dossiers/route";
import { brusselsDay, deadlineLimit } from "@/lib/brusselsDates";
import { withTimeout } from "@/lib/cache";
import { toIcs } from "@/lib/calendar";
import { currentQuarter, planningData } from "@/lib/radar";
import { WATCHLIST, parseProcedure } from "@/lib/dossiers";
import { epGet } from "@/lib/meps";
import type { CalendarEvent } from "@/lib/types";

const db = vi.hoisted(() => ({ changeEvent: { count: vi.fn(), findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ getPrisma: () => db }));
vi.mock("@/lib/meps", async (original) => ({ ...await original<typeof import("@/lib/meps")>(), epGet: vi.fn(), mepDirectory: async () => new Map() }));

const request = (path: string) => new Request(`https://example.test/api/${path}`);
const fetchSource = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-28T23:30:00Z")); // Sunday 29 March in Brussels
  vi.stubGlobal("fetch", fetchSource);
  db.changeEvent.findMany.mockResolvedValue([]);
  vi.mocked(epGet).mockResolvedValue({ data: [] });
});

afterEach(() => {
  (globalThis as { __euCache?: Map<string, unknown> }).__euCache?.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
});

function initiatives(dates: string[]) {
  fetchSource.mockImplementation(async (url: string) => {
    if (url.includes("searchInitiatives")) {
      return Response.json({ initiativeResultDtoPage: { totalPages: 1, content: dates.map((_, id) => ({ id })) } });
    }
    const id = Number(url.split("/").pop());
    if (!dates[id]) return Response.json({});
    return Response.json({ id, shortTitle: `Initiative ${id}`, publications: [
      { receivingFeedbackStatus: "OPEN", endDate: `${dates[id]} 23:59:59` },
    ] });
  });
}

describe("Brussels monitoring dates", () => {
  it("uses the local day across midnight, daylight saving and quarter boundaries", () => {
    expect(brusselsDay()).toBe("2026-03-29");
    expect(deadlineLimit("2026-10-20")).toBe("2026-11-03");
    expect(currentQuarter(new Date("2026-06-30T22:15:00Z"))).toBe("2026-3");
    expect(currentQuarter(new Date("2026-12-31T23:15:00Z"))).toBe("2027-1");
  });

  it("uses the same inclusive window in the home count, digest, and Outlook filter", async () => {
    initiatives(["2026/03/28", "2026/03/29", "2026/04/12", "2026/04/13"]);
    vi.mocked(epGet).mockImplementation(async (path) => {
      if (path.includes("year=2027")) throw new Error("Upcoming year unavailable");
      return { data: [{ activity_date: "2026-03-30" }] };
    });
    const [home, digest] = await Promise.all([
      calendar(request("calendar?view=home")).then((r) => r.json()),
      changes(request("changes?view=digest")).then((r) => r.json()),
    ]);
    expect(fetchSource).toHaveBeenCalledTimes(5); // concurrent requests share one scan
    expect(home.deadlineCount).toBe(2);
    expect(home.gaps[0]).toContain("2027");
    expect(digest.digest.deadlines.map((d: { id: string }) => d.id)).toEqual(["1", "2"]);
    const file = await calendar(request("calendar?filter=due&format=ics"));
    expect(file.headers.get("content-disposition")).not.toContain("partial");
    const ics = await file.text();
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("20260329");
    expect(ics).toContain("20260412");
    expect(ics).not.toContain("Plenary sitting");
  });

  it("keeps event identities stable when new items appear or dates change", () => {
    const event: CalendarEvent = { date: "2026-04-04", kind: "Consultation deadline", title: "Wind", url: "https://example.test/1" };
    const uid = (events: CalendarEvent[]) => toIcs(events).match(/^UID:.+$/gm);
    const inserted = { ...event, url: "https://example.test/2" };
    const ids = uid([inserted, { ...event, date: "2026-04-05" }]);
    expect(ids?.[1]).toBe(uid([event])?.[0]);
    expect(ids?.[0]).not.toBe(ids?.[1]);
  });

  it("skips unrelated sources for a plenary export and rejects impossible dates", async () => {
    const invalid = await calendar(request("calendar?sitting=2026-02-31"));
    expect(invalid.status).toBe(404);
    expect(epGet).not.toHaveBeenCalled();
    await calendar(request("calendar?filter=plenary&format=ics"));
    expect(fetchSource).not.toHaveBeenCalled();
  });
});

describe("Source coverage", () => {
  it("shows a real zero after a successful scan with no closing dates", async () => {
    initiatives(["2026/05/01"]);
    expect(await (await calendar(request("calendar?view=home"))).json()).toMatchObject({ deadlineCount: 0, gaps: [] });
    expect(await (await changes(request("changes?view=text"))).text()).toContain("- None.");
  });

  it("keeps plenary dates on a malformed Commission response without reporting zero deadlines", async () => {
    fetchSource.mockImplementation(async () => Response.json({}));
    vi.mocked(epGet).mockResolvedValueOnce({ data: [{ activity_date: "2026-04-03" }] });
    const home = await (await calendar(request("calendar?view=home"))).json();
    expect(home.deadlineCount).toBeNull();
    expect(home.events[0].kind).toBe("Plenary sitting");
    const text = await (await changes(request("changes?view=text"))).text();
    expect(text).toContain("could not be checked");
    expect(text).not.toContain("- None.");
    expect((await calendar(request("calendar?filter=due&format=ics"))).status).toBe(503);
  });

  it("retains good records and labels partial or outdated snapshots", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    initiatives(["2026/04/01", "2026/04/02", "2026/04/03", "2026/04/04", ""]);
    const partial = await planningData();
    expect(partial.items).toHaveLength(4);
    expect(partial.warning).toContain("incomplete");
    vi.advanceTimersByTime(13 * 60 * 60 * 1000);
    fetchSource.mockRejectedValue(new Error("offline"));
    const stale = await planningData();
    expect(stale.items).toEqual(partial.items);
    expect(stale.warning).toContain("could not be refreshed");
  });

  it("cleans up fast timers and lets a slow load finish after timeout", async () => {
    await withTimeout(Promise.resolve("ready"), 100, "Feed");
    expect(vi.getTimerCount()).toBe(0);
    const slow = new Promise((resolve) => setTimeout(() => resolve("saved"), 200));
    const timed = expect(withTimeout(slow, 100, "Feed")).rejects.toThrow("still loading");
    await vi.advanceTimersByTimeAsync(200);
    await timed;
    await expect(slow).resolves.toBe("saved");
  });
});

describe("Homepage requests", () => {
  it("discloses a capped digest when the home count exceeds the list limit", async () => {
    initiatives([]);
    db.changeEvent.findMany.mockResolvedValue(Array.from({ length: 501 }, (_, id) => ({
      id, source: "press", kind: "new", url: "https://example.test", detectedAt: new Date(),
    })));
    const { digest, text } = await (await changes(request("changes?view=digest"))).json();
    expect(digest.sections[0].changes).toHaveLength(500);
    expect(text).toContain("Only the latest 500 changes are included.");
  });

  it("counts changes without loading the digest, event rows or Commission data", async () => {
    db.changeEvent.count.mockResolvedValue(17);
    const response = await changes(request("changes?view=count"));
    expect(await response.json()).toEqual({ count: 17, persistent: true });
    expect(db.changeEvent.count).toHaveBeenCalledWith({ where: { detectedAt: { gte: new Date("2026-03-27T23:30:00Z") } } });
    expect(db.changeEvent.findMany).not.toHaveBeenCalled();
    expect(fetchSource).not.toHaveBeenCalled();
  });

  it("omits timelines and actor lists only on the home view", async () => {
    const proc = { had_participation: [{ participation_role: "def/ep-roles/RAPPORTEUR", had_participant_person: ["person/1"] }] };
    vi.mocked(epGet).mockResolvedValue({ data: [proc] });
    const cards = await (await dossiers(request("dossiers?view=home"))).json();
    const full = await (await dossiers(request("dossiers"))).json();
    expect(cards.dossiers[0].rapporteur.name).toBe("MEP 1");
    expect(cards.dossiers[0]).not.toHaveProperty("timeline");
    expect(cards.dossiers[0]).not.toHaveProperty("actors");
    expect(full.dossiers[0]).toEqual(parseProcedure(WATCHLIST[0], proc, new Map()));
  });
});
