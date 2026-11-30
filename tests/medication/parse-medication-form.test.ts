/**
 * MEDICATION · Add / edit medication form parsing
 * Source under test: src/lib/medication-form.ts (parseMedicationForm, normaliseMedication, roundsFromForm)
 * Tracker: docs/TESTING.md → "MED-FORM-*"
 *
 * Tests named "KNOWN GAP" use `it.fails`: they describe the behaviour we WANT,
 * and currently fail. Vitest reports them as passing *because* they fail. When
 * the gap is fixed the test will flip to red — then change `it.fails` → `it`
 * and update the tracker.
 */
import { describe, expect, it } from "vitest";
import {
  normaliseMedication,
  parseMedicationForm,
  roundsFromForm,
} from "@/lib/medication-form";

/** Build a FormData the way the browser would submit the medication form. */
function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

/** Field → message map, same shape the form shows under each input. */
function errorsOf(result: ReturnType<typeof parseMedicationForm>) {
  if (result.success) return {};
  return Object.fromEntries(result.error.issues.map((i) => [String(i.path[0]), i.message]));
}

const minimal = { name: "Paracetamol" };

describe("MED-FORM · text fields", () => {
  it("MED-FORM-01 accepts a minimal form (name only) and defaults everything else", () => {
    const r = parseMedicationForm(form(minimal));
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({
      name: "Paracetamol",
      form: "",
      strength: "",
      route: "",
      directions: "",
      prescriber: "",
      startDate: "",
      endDate: "",
      isControlledDrug: false,
      isPrn: false,
      prnReason: "",
    });
    expect(r.data?.prnMaxDosePerDay).toBeUndefined();
    expect(r.data?.prnMinIntervalMinutes).toBeUndefined();
  });

  it("MED-FORM-02 missing optional fields (FormData.get → null) become empty strings via `?? \"\"`", () => {
    const r = parseMedicationForm(form(minimal));
    expect(r.data?.strength).toBe("");
    expect(r.data?.directions).toBe("");
  });

  it("MED-FORM-03 trims whitespace on text fields", () => {
    const r = parseMedicationForm(form({ name: "  Ramipril  ", strength: " 5mg " }));
    expect(r.data?.name).toBe("Ramipril");
    expect(r.data?.strength).toBe("5mg");
  });

  it("MED-FORM-04 rejects a whitespace-only name with 'Name is required'", () => {
    const r = parseMedicationForm(form({ name: "   " }));
    expect(r.success).toBe(false);
    expect(errorsOf(r).name).toBe("Name is required");
  });

  it("MED-FORM-05 rejects a missing name field (server-side, e.g. tampered form)", () => {
    const r = parseMedicationForm(form({}));
    expect(r.success).toBe(false);
    expect(errorsOf(r)).toHaveProperty("name");
  });

  it.fails("MED-FORM-06 KNOWN GAP: missing name shows the friendly 'Name is required' message", () => {
    // Today: name has no `?? ""`, so null reaches zod → "Invalid input: expected string, received null".
    const r = parseMedicationForm(form({}));
    expect(errorsOf(r).name).toBe("Name is required");
  });

  it("MED-FORM-07 enforces max lengths (name 200, strength 100, directions 2000, prnReason 500)", () => {
    expect(parseMedicationForm(form({ name: "a".repeat(200) })).success).toBe(true);
    expect(errorsOf(parseMedicationForm(form({ name: "a".repeat(201) })))).toHaveProperty("name");
    expect(
      errorsOf(parseMedicationForm(form({ ...minimal, strength: "a".repeat(101) }))),
    ).toHaveProperty("strength");
    expect(
      errorsOf(parseMedicationForm(form({ ...minimal, directions: "a".repeat(2001) }))),
    ).toHaveProperty("directions");
    expect(
      errorsOf(parseMedicationForm(form({ ...minimal, prnReason: "a".repeat(501) }))),
    ).toHaveProperty("prnReason");
  });
});

describe("MED-FORM · checkboxes", () => {
  it("MED-FORM-08 a ticked checkbox ('on') becomes true", () => {
    const r = parseMedicationForm(form({ ...minimal, isControlledDrug: "on", isPrn: "on" }));
    expect(r.data?.isControlledDrug).toBe(true);
    expect(r.data?.isPrn).toBe(true);
  });

  it("MED-FORM-09 an unticked checkbox (field absent) becomes false", () => {
    const r = parseMedicationForm(form(minimal));
    expect(r.data?.isControlledDrug).toBe(false);
    expect(r.data?.isPrn).toBe(false);
  });

  it("MED-FORM-10 any value other than exactly 'on' is false (e.g. 'true', 'ON')", () => {
    expect(parseMedicationForm(form({ ...minimal, isPrn: "true" })).data?.isPrn).toBe(false);
    expect(parseMedicationForm(form({ ...minimal, isPrn: "ON" })).data?.isPrn).toBe(false);
  });
});

describe("MED-FORM · PRN number fields", () => {
  const prn = { ...minimal, isPrn: "on" };

  it("MED-FORM-11 converts valid numbers", () => {
    const r = parseMedicationForm(
      form({ ...prn, prnMaxDosePerDay: "4", prnMinIntervalMinutes: "240" }),
    );
    expect(r.data?.prnMaxDosePerDay).toBe(4);
    expect(r.data?.prnMinIntervalMinutes).toBe(240);
  });

  it("MED-FORM-12 blank or whitespace-only input → undefined (not 0)", () => {
    const r = parseMedicationForm(form({ ...prn, prnMaxDosePerDay: "", prnMinIntervalMinutes: "   " }));
    expect(r.success).toBe(true);
    expect(r.data?.prnMaxDosePerDay).toBeUndefined();
    expect(r.data?.prnMinIntervalMinutes).toBeUndefined();
  });

  it("MED-FORM-13 tolerates surrounding spaces (' 2 ' → 2)", () => {
    expect(parseMedicationForm(form({ ...prn, prnMaxDosePerDay: " 2 " })).data?.prnMaxDosePerDay).toBe(2);
  });

  it.each([
    ["non-numeric", "abc"],
    ["decimal", "2.5"],
    ["zero", "0"],
    ["negative", "-1"],
    ["Infinity", "Infinity"],
  ])("MED-FORM-14 rejects %s max dose (%s)", (_label, value) => {
    const r = parseMedicationForm(form({ ...prn, prnMaxDosePerDay: value }));
    expect(r.success).toBe(false);
    expect(errorsOf(r)).toHaveProperty("prnMaxDosePerDay");
  });

  it.each([["abc"], ["2.5"], ["0"], ["-30"]])(
    "MED-FORM-15 rejects invalid min interval (%s)",
    (value) => {
      const r = parseMedicationForm(form({ ...prn, prnMinIntervalMinutes: value }));
      expect(errorsOf(r)).toHaveProperty("prnMinIntervalMinutes");
    },
  );

  it("MED-FORM-16 scientific notation is accepted as its numeric value ('1e1' → 10)", () => {
    // Documented behaviour, not necessarily desired — Number('1e1') === 10.
    expect(parseMedicationForm(form({ ...prn, prnMaxDosePerDay: "1e1" })).data?.prnMaxDosePerDay).toBe(10);
  });

  it.fails("MED-FORM-17 KNOWN GAP: rejects an unrealistic max dose per day (e.g. 3,000,000,000)", () => {
    // No upper bound today. 3e9 also overflows a Postgres `integer` column, so the
    // save fails later with a generic "Could not save the medication" instead of a field error.
    const r = parseMedicationForm(form({ ...prn, prnMaxDosePerDay: "3000000000" }));
    expect(r.success).toBe(false);
  });

  it.fails("MED-FORM-18 KNOWN GAP: invalid number shows a staff-friendly message", () => {
    // Today the field error is zod's raw "Invalid input: expected number, received NaN".
    const r = parseMedicationForm(form({ ...prn, prnMaxDosePerDay: "abc" }));
    expect(errorsOf(r).prnMaxDosePerDay).not.toMatch(/Invalid input|NaN/);
  });

  it.fails("MED-FORM-19 KNOWN GAP: a PRN medication must have a max dose or a min interval", () => {
    // PRN with neither limit saves fine, so checkPrnSafety can never warn for it.
    const r = parseMedicationForm(form(prn));
    expect(r.success).toBe(false);
  });
});

describe("MED-FORM · dates", () => {
  it("MED-FORM-20 accepts valid ISO dates and blanks", () => {
    expect(
      parseMedicationForm(form({ ...minimal, startDate: "2026-11-01", endDate: "2026-12-01" })).success,
    ).toBe(true);
    expect(parseMedicationForm(form({ ...minimal, startDate: "", endDate: "" })).success).toBe(true);
  });

  it.each([["2026-02-30"], ["2026-13-01"], ["01/11/2026"], ["tomorrow"]])(
    "MED-FORM-21 rejects invalid start date %s",
    (value) => {
      expect(errorsOf(parseMedicationForm(form({ ...minimal, startDate: value })))).toHaveProperty(
        "startDate",
      );
    },
  );

  it.fails("MED-FORM-22 KNOWN GAP: end date before start date is rejected", () => {
    const r = parseMedicationForm(
      form({ ...minimal, startDate: "2026-12-01", endDate: "2026-11-01" }),
    );
    expect(r.success).toBe(false);
  });
});

describe("MED-FORM · normaliseMedication", () => {
  it("MED-FORM-23 turns empty strings into null for the DB", () => {
    const r = parseMedicationForm(form(minimal));
    const v = normaliseMedication(r.data!);
    expect(v).toMatchObject({
      form: null,
      strength: null,
      route: null,
      directions: null,
      prescriber: null,
      startDate: null,
      endDate: null,
    });
  });

  it("MED-FORM-24 keeps PRN limits when isPrn is ticked", () => {
    const r = parseMedicationForm(
      form({ ...minimal, isPrn: "on", prnMaxDosePerDay: "4", prnMinIntervalMinutes: "240", prnReason: "Pain" }),
    );
    expect(normaliseMedication(r.data!)).toMatchObject({
      isPrn: true,
      prnMaxDosePerDay: 4,
      prnMinIntervalMinutes: 240,
      prnReason: "Pain",
    });
  });

  it("MED-FORM-25 clears PRN fields when isPrn is NOT ticked (stale values from a hidden section)", () => {
    const r = parseMedicationForm(
      form({ ...minimal, prnMaxDosePerDay: "4", prnMinIntervalMinutes: "240", prnReason: "Pain" }),
    );
    expect(normaliseMedication(r.data!)).toMatchObject({
      isPrn: false,
      prnMaxDosePerDay: null,
      prnMinIntervalMinutes: null,
      prnReason: null,
    });
  });

  it("MED-FORM-26 PRN with blank limits stores null (no limit)", () => {
    const r = parseMedicationForm(form({ ...minimal, isPrn: "on" }));
    const v = normaliseMedication(r.data!);
    expect(v.prnMaxDosePerDay).toBeNull();
    expect(v.prnMinIntervalMinutes).toBeNull();
  });
});

describe("MED-FORM · roundsFromForm", () => {
  it("MED-FORM-27 returns ticked rounds in round order, regardless of submit order", () => {
    const fd = form({ round_bedtime: "on", round_morning: "on" });
    expect(roundsFromForm(fd)).toEqual(["morning", "bedtime"]);
  });

  it("MED-FORM-28 ignores unknown round names and unticked boxes", () => {
    const fd = form({ round_midnight: "on", round_lunchtime: "" });
    expect(roundsFromForm(fd)).toEqual([]);
  });

  it("MED-FORM-29 no rounds ticked → empty list (scheduled med with no rounds is currently allowed)", () => {
    // See tracker MED-GAP: a non-PRN medication with zero rounds never appears on any round page.
    expect(roundsFromForm(form(minimal))).toEqual([]);
  });
});
