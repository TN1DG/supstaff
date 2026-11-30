/**
 * MEDICATION · Round scheduling, dose status, PRN safety
 * Source under test: src/lib/medication.ts
 * Tracker: docs/TESTING.md → "MED-ROUND-*", "MED-STATUS-*", "MED-PRN-*"
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  DOSE_STATUS_META,
  MEDICATION_ROUNDS,
  checkPrnSafety,
  dayCode,
  displayDoseStatus,
  isMedicationRound,
  isRoundWindowClosed,
  isScheduledToday,
  medicationRoundScheduledAt,
  roundLabel,
} from "@/lib/medication";

/** Local wall-clock time on a given date — same construction the app uses. */
function at(dateIso: string, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(`${dateIso}T00:00:00`);
  d.setHours(h, m, 0, 0);
  return d;
}

const DAY = "2026-11-25"; // a Wednesday

describe("MED-ROUND · round definitions", () => {
  it("MED-ROUND-01 has four rounds in time order: morning 08:00, lunchtime 12:00, teatime 17:00, bedtime 22:00", () => {
    expect(MEDICATION_ROUNDS.map((r) => `${r.round}@${r.time}`)).toEqual([
      "morning@08:00",
      "lunchtime@12:00",
      "teatime@17:00",
      "bedtime@22:00",
    ]);
  });

  it("MED-ROUND-02 isMedicationRound accepts real rounds and rejects anything else", () => {
    expect(isMedicationRound("morning")).toBe(true);
    expect(isMedicationRound("bedtime")).toBe(true);
    expect(isMedicationRound("Morning")).toBe(false);
    expect(isMedicationRound("midnight")).toBe(false);
    expect(isMedicationRound("")).toBe(false);
  });

  it("MED-ROUND-03 roundLabel gives the display label, falling back to the raw value", () => {
    expect(roundLabel("teatime")).toBe("Teatime");
    expect(roundLabel("unknown")).toBe("unknown");
  });

  it("MED-ROUND-04 medicationRoundScheduledAt puts each round at its local clock time", () => {
    const d = medicationRoundScheduledAt(DAY, "teatime");
    expect(d.getHours()).toBe(17);
    expect(d.getMinutes()).toBe(0);
    expect(d.getDate()).toBe(25);
  });
});

describe("MED-ROUND · dose windows", () => {
  it("MED-ROUND-05 a round's window closes when the next round starts", () => {
    expect(isRoundWindowClosed(DAY, "morning", at(DAY, "11:59"))).toBe(false);
    expect(isRoundWindowClosed(DAY, "morning", at(DAY, "12:00"))).toBe(true);
  });

  it("MED-ROUND-06 the bedtime window closes 2 hours after bedtime (00:00 next day)", () => {
    expect(isRoundWindowClosed(DAY, "bedtime", at(DAY, "23:59"))).toBe(false);
    expect(isRoundWindowClosed(DAY, "bedtime", at("2026-11-26", "00:00"))).toBe(true);
  });
});

describe("MED-STATUS · displayDoseStatus", () => {
  it("MED-STATUS-01 before the round time → not_due", () => {
    expect(displayDoseStatus(at(DAY, "08:00"), null, at(DAY, "07:59"), DAY, "morning")).toBe("not_due");
  });

  it("MED-STATUS-02 from the round time until the next round → due", () => {
    expect(displayDoseStatus(at(DAY, "08:00"), null, at(DAY, "08:00"), DAY, "morning")).toBe("due");
    expect(displayDoseStatus(at(DAY, "08:00"), null, at(DAY, "11:59"), DAY, "morning")).toBe("due");
  });

  it("MED-STATUS-03 after the window closes with nothing recorded → missed", () => {
    expect(displayDoseStatus(at(DAY, "08:00"), null, at(DAY, "12:00"), DAY, "morning")).toBe("missed");
  });

  it("MED-STATUS-04 a recorded outcome always wins, whatever the time", () => {
    expect(displayDoseStatus(at(DAY, "08:00"), "refused", at(DAY, "07:00"), DAY, "morning")).toBe("refused");
    expect(displayDoseStatus(at(DAY, "08:00"), "given", at(DAY, "23:00"), DAY, "morning")).toBe("given");
  });

  it("MED-STATUS-05 every possible status has a tone + label (no blank badges)", () => {
    for (const status of ["not_due", "due", "missed", "given", "self_admin", "refused", "omitted", "not_available"] as const) {
      expect(DOSE_STATUS_META[status].label.length).toBeGreaterThan(0);
      expect(DOSE_STATUS_META[status].tone).toBeTruthy();
    }
  });

  it("MED-STATUS-06 colour rules: missed = danger, given = success, not_available = info", () => {
    expect(DOSE_STATUS_META.missed.tone).toBe("danger");
    expect(DOSE_STATUS_META.given.tone).toBe("success");
    expect(DOSE_STATUS_META.not_available.tone).toBe("info");
    expect(DOSE_STATUS_META.refused.tone).toBe("warning");
  });
});

describe("MED-ROUND · isScheduledToday", () => {
  const wednesday = new Date(`${DAY}T10:00:00`);

  it("MED-ROUND-07 dayCode maps dates to sun…sat", () => {
    expect(dayCode(wednesday)).toBe("wed");
    expect(dayCode(new Date("2026-11-29T10:00:00"))).toBe("sun");
  });

  it("MED-ROUND-08 true only when both the round and today's day match", () => {
    const everyDay = { roundSlot: "morning", daysOfWeek: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] };
    expect(isScheduledToday(everyDay, "morning", wednesday)).toBe(true);
    expect(isScheduledToday(everyDay, "bedtime", wednesday)).toBe(false);
  });

  it("MED-ROUND-09 a weekly medication only shows on its days", () => {
    const mondaysOnly = { roundSlot: "morning", daysOfWeek: ["mon"] };
    expect(isScheduledToday(mondaysOnly, "morning", wednesday)).toBe(false);
    expect(isScheduledToday(mondaysOnly, "morning", new Date("2026-11-23T10:00:00"))).toBe(true);
  });
});

describe("MED-PRN · checkPrnSafety", () => {
  const now = at(DAY, "14:00");
  const minsAgo = (m: number) => ({ administeredAt: new Date(now.getTime() - m * 60_000) });

  it("MED-PRN-01 no limits set → never warns", () => {
    const med = { prnMaxDosePerDay: null, prnMinIntervalMinutes: null };
    expect(checkPrnSafety(med, [minsAgo(1), minsAgo(2), minsAgo(3)], now).warning).toBeNull();
  });

  it("MED-PRN-02 first dose of the day → no warning", () => {
    const med = { prnMaxDosePerDay: 4, prnMinIntervalMinutes: 240 };
    expect(checkPrnSafety(med, [], now).warning).toBeNull();
  });

  it("MED-PRN-03 under the daily max and past the interval → no warning", () => {
    const med = { prnMaxDosePerDay: 4, prnMinIntervalMinutes: 240 };
    expect(checkPrnSafety(med, [minsAgo(300)], now).warning).toBeNull();
  });

  it("MED-PRN-04 daily max reached → max-dose warning", () => {
    const med = { prnMaxDosePerDay: 2, prnMinIntervalMinutes: null };
    expect(checkPrnSafety(med, [minsAgo(500), minsAgo(300)], now).warning).toBe(
      "Already given 2 times today — max is 2.",
    );
  });

  it("MED-PRN-05 singular wording when max is 1", () => {
    const med = { prnMaxDosePerDay: 1, prnMinIntervalMinutes: null };
    expect(checkPrnSafety(med, [minsAgo(300)], now).warning).toBe("Already given 1 time today — max is 1.");
  });

  it("MED-PRN-06 too soon since the last dose → interval warning", () => {
    const med = { prnMaxDosePerDay: null, prnMinIntervalMinutes: 240 };
    expect(checkPrnSafety(med, [minsAgo(90)], now).warning).toBe(
      "Only 90 minutes since the last dose — minimum interval is 240 minutes.",
    );
  });

  it("MED-PRN-07 interval is measured from the MOST RECENT dose, not the first", () => {
    const med = { prnMaxDosePerDay: null, prnMinIntervalMinutes: 60 };
    // order deliberately scrambled
    expect(checkPrnSafety(med, [minsAgo(300), minsAgo(30), minsAgo(200)], now).warning).toMatch(/Only 30 minutes/);
  });

  it("MED-PRN-08 exactly at the interval → allowed", () => {
    const med = { prnMaxDosePerDay: null, prnMinIntervalMinutes: 60 };
    expect(checkPrnSafety(med, [minsAgo(60)], now).warning).toBeNull();
  });

  it("MED-PRN-09 when both limits are broken, the max-dose warning takes priority", () => {
    const med = { prnMaxDosePerDay: 1, prnMinIntervalMinutes: 240 };
    expect(checkPrnSafety(med, [minsAgo(10)], now).warning).toMatch(/max is 1/);
  });

  it.fails("MED-PRN-10 KNOWN GAP: 59m 40s after a dose with a 60-minute interval still warns", () => {
    // minutesSince uses Math.round, so 59.67 → 60 and the check passes ~20s early.
    // Fix: Math.floor (or compare milliseconds).
    const med = { prnMaxDosePerDay: null, prnMinIntervalMinutes: 60 };
    const dose = { administeredAt: new Date(now.getTime() - (59 * 60 + 40) * 1000) };
    expect(checkPrnSafety(med, [dose], now).warning).not.toBeNull();
  });
});

describe("MED-TZ · server timezone", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it.fails("MED-TZ-01 KNOWN GAP: on a UTC server (Vercel), the summer morning round is still 08:00 UK time", () => {
    // Round times are built with the SERVER's local clock. Vercel runs in UTC, so
    // during British Summer Time "08:00" is really 09:00 in the house — and doses
    // recorded between 00:00 and 01:00 BST land on the previous day's MAR.
    process.env.TZ = "UTC";
    const scheduled = medicationRoundScheduledAt("2026-07-01", "morning");
    const ukHour = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      hour: "2-digit",
      hour12: false,
    }).format(scheduled);
    expect(ukHour).toBe("08");
  });
});
