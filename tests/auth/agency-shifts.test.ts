import { describe, expect, it } from "vitest";
import {
  currentAndPreviousShifts,
  isShiftKeyIn,
  londonClock,
} from "@/lib/shifts";

// Times are given in UTC; comments show UK time. 30 Nov 2026 is GMT (UTC+0),
// 1 Jul 2026 is BST (UTC+1).
const keys = (iso: string) =>
  currentAndPreviousShifts(new Date(iso))
    .map((k) => `${k.date} ${k.shift}`)
    .sort();

describe("currentAndPreviousShifts (agency handover window)", () => {
  it("03:00 — inside last night's shift; previous is yesterday's late", () => {
    expect(keys("2026-11-30T03:00:00Z")).toEqual([
      "2026-11-29 late",
      "2026-11-29 night",
    ]);
  });

  it("14:00 — early and late overlap, both current; previous is last night", () => {
    expect(keys("2026-11-30T14:00:00Z")).toEqual([
      "2026-11-29 night",
      "2026-11-30 early",
      "2026-11-30 late",
    ]);
  });

  it("20:50 — late and night overlap at evening handover", () => {
    expect(keys("2026-11-30T20:50:00Z")).toEqual([
      "2026-11-30 early",
      "2026-11-30 late",
      "2026-11-30 night",
    ]);
  });

  it("08:00 exactly — night has just ended (previous), early is current", () => {
    expect(keys("2026-11-30T08:00:00Z")).toEqual([
      "2026-11-29 night",
      "2026-11-30 early",
    ]);
  });

  it("07:59 — still the night shift that started yesterday evening", () => {
    expect(keys("2026-11-30T07:59:00Z")).toContain("2026-11-29 night");
    expect(keys("2026-11-30T07:59:00Z")).not.toContain("2026-11-30 early");
  });

  it("uses UK time in summer, not server UTC (BUG-01 class)", () => {
    // 07:30 UTC on 1 Jul = 08:30 BST: early shift has started.
    expect(keys("2026-07-01T07:30:00Z")).toContain("2026-07-01 early");
    expect(londonClock(new Date("2026-07-01T07:30:00Z")).minutes).toBe(8 * 60 + 30);
  });

  it("never exposes older handovers (e.g. two nights ago)", () => {
    const allowed = currentAndPreviousShifts(new Date("2026-11-30T03:00:00Z"));
    expect(isShiftKeyIn(allowed, { date: "2026-11-28", shift: "night" })).toBe(false);
    expect(isShiftKeyIn(allowed, { date: "2026-11-29", shift: "early" })).toBe(false);
  });
});
