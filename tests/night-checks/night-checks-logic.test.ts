/**
 * NIGHT CHECKS · Round timing, status, rooms
 * Source under test: src/lib/night-checks.ts
 * Tracker: docs/TESTING.md → "NC-*"
 */
import { describe, expect, it } from "vitest";
import {
  ALL_ROOM_NUMBERS,
  CHECKLIST_ITEM_STATUS_META,
  ROUND_STATUS_META,
  ROUND_TIMES,
  currentNightOf,
  displayRoundStatus,
  isRoundTime,
  isValidRoomNumber,
  isoDate,
  roomFloor,
  roundScheduledAt,
} from "@/lib/night-checks";

const local = (iso: string) => new Date(iso); // "YYYY-MM-DDTHH:mm:ss" (no Z) = local time

describe("NC-DATE · dates", () => {
  it("NC-DATE-01 isoDate uses the LOCAL calendar date (not UTC)", () => {
    expect(isoDate(local("2026-11-25T23:59:00"))).toBe("2026-11-25");
    expect(isoDate(local("2026-11-26T00:01:00"))).toBe("2026-11-26");
  });

  it("NC-DATE-02 isoDate zero-pads month and day", () => {
    expect(isoDate(local("2026-03-05T12:00:00"))).toBe("2026-03-05");
  });

  it("NC-DATE-03 currentNightOf: 23:30 belongs to tonight", () => {
    expect(currentNightOf(local("2026-11-25T23:30:00"))).toBe("2026-11-25");
  });

  it("NC-DATE-04 currentNightOf: 03:00 belongs to the previous evening's night", () => {
    expect(currentNightOf(local("2026-11-26T03:00:00"))).toBe("2026-11-25");
  });

  it("NC-DATE-05 currentNightOf: noon is the switch-over point", () => {
    expect(currentNightOf(local("2026-11-26T11:59:00"))).toBe("2026-11-25");
    expect(currentNightOf(local("2026-11-26T12:00:00"))).toBe("2026-11-26");
  });

  it("NC-DATE-06 currentNightOf handles month and year boundaries", () => {
    expect(currentNightOf(local("2026-12-01T02:00:00"))).toBe("2026-11-30");
    expect(currentNightOf(local("2027-01-01T05:00:00"))).toBe("2026-12-31");
  });
});

describe("NC-ROUND · round slots", () => {
  it("NC-ROUND-01 five rounds: 23:00, 01:00, 03:00, 05:00, 07:00", () => {
    expect([...ROUND_TIMES]).toEqual(["23:00", "01:00", "03:00", "05:00", "07:00"]);
  });

  it("NC-ROUND-02 isRoundTime rejects anything that isn't a slot", () => {
    expect(isRoundTime("03:00")).toBe(true);
    expect(isRoundTime("02:00")).toBe(false);
    expect(isRoundTime("3:00")).toBe(false);
  });

  it("NC-ROUND-03 23:00 stays on the check date; 01:00–07:00 roll to the next day", () => {
    expect(roundScheduledAt("2026-11-25", "23:00")).toEqual(local("2026-11-25T23:00:00"));
    expect(roundScheduledAt("2026-11-25", "01:00")).toEqual(local("2026-11-26T01:00:00"));
    expect(roundScheduledAt("2026-11-25", "07:00")).toEqual(local("2026-11-26T07:00:00"));
  });

  it("NC-ROUND-04 roll-over works across the end of a month", () => {
    expect(roundScheduledAt("2026-11-30", "05:00")).toEqual(local("2026-12-01T05:00:00"));
  });
});

describe("NC-STATUS · displayRoundStatus", () => {
  const night = "2026-11-25";

  it("NC-STATUS-01 before the slot → not_due", () => {
    expect(displayRoundStatus(night, "01:00", null, local("2026-11-26T00:59:00"))).toBe("not_due");
  });

  it("NC-STATUS-02 from the slot until the next slot → due", () => {
    expect(displayRoundStatus(night, "23:00", null, local("2026-11-25T23:00:00"))).toBe("due");
    expect(displayRoundStatus(night, "23:00", null, local("2026-11-26T00:59:00"))).toBe("due");
  });

  it("NC-STATUS-03 once the next slot starts with no check-in → missed", () => {
    expect(displayRoundStatus(night, "23:00", null, local("2026-11-26T01:00:00"))).toBe("missed");
  });

  it("NC-STATUS-04 the last round (07:00) stays due until 09:00", () => {
    expect(displayRoundStatus(night, "07:00", null, local("2026-11-26T08:59:00"))).toBe("due");
    expect(displayRoundStatus(night, "07:00", null, local("2026-11-26T09:00:00"))).toBe("missed");
  });

  it("NC-STATUS-05 a stored status always wins", () => {
    expect(displayRoundStatus(night, "03:00", "complete", local("2026-11-25T20:00:00"))).toBe("complete");
    expect(displayRoundStatus(night, "03:00", "in_progress", local("2026-11-26T10:00:00"))).toBe("in_progress");
  });

  it("NC-STATUS-06 every status has a tone + label; in_progress looks different from due", () => {
    for (const meta of Object.values(ROUND_STATUS_META)) {
      expect(meta.label).toBeTruthy();
      expect(meta.tone).toBeTruthy();
    }
    expect(ROUND_STATUS_META.in_progress.tone).not.toBe(ROUND_STATUS_META.due.tone);
    expect(ROUND_STATUS_META.missed.tone).toBe("danger");
  });

  it("NC-STATUS-07 checklist item statuses: ok / attention / na all have labels", () => {
    expect(CHECKLIST_ITEM_STATUS_META.ok.label).toBe("OK");
    expect(CHECKLIST_ITEM_STATUS_META.attention.tone).toBe("warning");
    expect(CHECKLIST_ITEM_STATUS_META.na.tone).toBe("neutral");
  });

  it.fails("NC-CRON-01 KNOWN GAP: the daily 'missed' sweep (vercel.json, 08:00) runs after the 07:00 round has closed", () => {
    // The cron persists `missed` for every slot with no row. At 08:00 the 07:00
    // round is still `due` until 09:00 — so a late-but-valid check-in at 08:15
    // is redirected to a stored `missed` round that can't be completed.
    // Fix: move the cron to ≥ 09:00 UK (mind UTC vs BST), or skip slots whose window is still open.
    const cronRunsAt = local("2026-11-26T08:00:00");
    expect(displayRoundStatus("2026-11-25", "07:00", null, cronRunsAt)).toBe("missed");
  });
});

describe("NC-ROOM · rooms & floors", () => {
  it("NC-ROOM-01 15 rooms across 3 floors", () => {
    expect(ALL_ROOM_NUMBERS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it("NC-ROOM-02 roomFloor maps rooms to floors", () => {
    expect(roomFloor(1)).toBe(1);
    expect(roomFloor(5)).toBe(1);
    expect(roomFloor(6)).toBe(2);
    expect(roomFloor(15)).toBe(3);
  });

  it.each([[0], [16], [-1], [2.5], [Number.NaN]])("NC-ROOM-03 %s is not a real room", (n) => {
    expect(isValidRoomNumber(n)).toBe(false);
    expect(roomFloor(n)).toBeNull();
  });
});
