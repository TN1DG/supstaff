import type { ShiftType } from "@/db/schema";

/**
 * The service's shift pattern, in UK wall-clock minutes from midnight of the
 * shift's own date. Shifts overlap on purpose (handover time), and the night
 * shift runs past midnight, so its end is > 24h.
 *
 *   early  08:00 – 16:00
 *   late   13:00 – 21:00
 *   night  20:45 – 08:00 next day   (a night handover is dated the evening it starts)
 */
export const SHIFT_WINDOWS: Record<ShiftType, { start: number; end: number }> = {
  early: { start: 8 * 60, end: 16 * 60 },
  late: { start: 13 * 60, end: 21 * 60 },
  night: { start: 20 * 60 + 45, end: 24 * 60 + 8 * 60 },
};

const SHIFTS: ShiftType[] = ["early", "late", "night"];
const ZONE = "Europe/London";

export type ShiftKey = { date: string; shift: ShiftType };

/** UK date (YYYY-MM-DD) and minutes since UK midnight, whatever the server's TZ. */
export function londonClock(now: Date): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Shifts running right now (two during an overlap) plus the shift that most
 * recently ended — "the one I'm taking over from". This is what agency staff
 * may read in the handover list.
 */
export function currentAndPreviousShifts(now: Date): ShiftKey[] {
  const { date, minutes } = londonClock(now);

  // Every shift that started yesterday or today, on one timeline measured in
  // minutes from today's UK midnight.
  const windows = [-1, 0].flatMap((dayOffset) =>
    SHIFTS.map((shift) => ({
      key: { date: addDays(date, dayOffset), shift },
      start: SHIFT_WINDOWS[shift].start + dayOffset * 1440,
      end: SHIFT_WINDOWS[shift].end + dayOffset * 1440,
    })),
  );

  const current = windows.filter((w) => w.start <= minutes && minutes < w.end);
  const ended = windows.filter((w) => w.end <= minutes);
  const previous = ended.reduce<(typeof windows)[number] | null>(
    (latest, w) => (!latest || w.end > latest.end ? w : latest),
    null,
  );

  return [...current, ...(previous ? [previous] : [])].map((w) => w.key);
}

export function isShiftKeyIn(keys: ShiftKey[], key: ShiftKey): boolean {
  return keys.some((k) => k.date === key.date && k.shift === key.shift);
}
