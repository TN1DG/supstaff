/**
 * NIGHT CHECKS · Round timing, status, rooms
 * Source under test: src/lib/night-checks.ts
 * Tracker: docs/TESTING.md → "NC-*"
 */
import { describe, expect, it } from "vitest";
import {
  ALL_ROOM_NUMBERS,
  CHECKLIST_ITEM_STATUS_META,
  isValidRoomNumber,
  isoDate,
  roomFloor,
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

});

describe("NC-STATUS · checklist item statuses", () => {
  it("NC-STATUS-07 checklist item statuses: ok / attention / na all have labels", () => {
    expect(CHECKLIST_ITEM_STATUS_META.ok.label).toBe("OK");
    expect(CHECKLIST_ITEM_STATUS_META.attention.tone).toBe("warning");
    expect(CHECKLIST_ITEM_STATUS_META.na.tone).toBe("neutral");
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
