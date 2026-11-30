import { and, eq, or, type SQL } from "drizzle-orm";
import { handovers, type ShiftType, type StaffRole } from "@/db/schema";
import { isAgency } from "@/lib/sso-policy";
import { currentAndPreviousShifts, isShiftKeyIn } from "@/lib/shifts";

/*
 * What agency (bank) staff may see — decided with the service:
 *   - handovers: the current shift(s) and the one before, to read and write
 *   - night checks and building reports: as permanent staff
 *   - medication: no access
 *   - residents: display name, room, risk flags, support notes only
 *     (no legal full name, date of birth, admission date, key worker, medicines)
 */

type Who = { role: StaffRole };
type HandoverKey = { handoverDate: string; shift: ShiftType };

/** Extra WHERE for handover lists: agency staff only get the allowed shifts. */
export function agencyHandoverWhere(who: Who, now = new Date()): SQL | undefined {
  if (!isAgency(who.role)) return undefined;
  const keys = currentAndPreviousShifts(now);
  return or(
    ...keys.map((k) =>
      and(eq(handovers.handoverDate, k.date), eq(handovers.shift, k.shift)),
    ),
  );
}

/** Single-handover gate for pages, routes and actions. */
export function canAccessHandover(who: Who, h: HandoverKey, now = new Date()): boolean {
  if (!isAgency(who.role)) return true;
  return isShiftKeyIn(currentAndPreviousShifts(now), {
    date: h.handoverDate,
    shift: h.shift,
  });
}

export const AGENCY_HANDOVER_DENIED =
  "Agency staff can only open the current and previous shift's handover.";

/** Name agency staff see: preferred (or first) name + surname, no legal full name. */
export function residentDisplayName(r: {
  firstName: string;
  lastName: string;
  preferredName: string | null;
}): string {
  return `${r.preferredName || r.firstName} ${r.lastName}`;
}
