import { z } from "zod";
import { MEDICATION_ROUNDS } from "@/lib/medication";

/**
 * Validation + parsing for the add/edit medication form.
 *
 * Lives outside `medication/actions.ts` because a `"use server"` file may only
 * export async functions — keeping it here lets the parser be unit-tested
 * (see tests/medication/parse-medication-form.test.ts) and reused.
 */
export const medicationSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  form: z.string().trim().max(100).optional().or(z.literal("")),
  strength: z.string().trim().max(100).optional().or(z.literal("")),
  route: z.string().trim().max(100).optional().or(z.literal("")),
  directions: z.string().trim().max(2000).optional().or(z.literal("")),
  prescriber: z.string().trim().max(200).optional().or(z.literal("")),
  startDate: z.string().date().optional().or(z.literal("")),
  endDate: z.string().date().optional().or(z.literal("")),
  isControlledDrug: z.boolean(),
  isPrn: z.boolean(),
  prnMaxDosePerDay: z.number().int().positive().optional(),
  prnMinIntervalMinutes: z.number().int().positive().optional(),
  prnReason: z.string().trim().max(500).optional().or(z.literal("")),
});

export type MedicationInput = z.infer<typeof medicationSchema>;

/** Raw `FormData` → zod `safeParse` result. Checkboxes send "on" when ticked; blank number inputs become `undefined`. */
export function parseMedicationForm(formData: FormData) {
  const prnMaxRaw = formData.get("prnMaxDosePerDay");
  const prnIntervalRaw = formData.get("prnMinIntervalMinutes");
  return medicationSchema.safeParse({
    name: formData.get("name"),
    form: formData.get("form") ?? "",
    strength: formData.get("strength") ?? "",
    route: formData.get("route") ?? "",
    directions: formData.get("directions") ?? "",
    prescriber: formData.get("prescriber") ?? "",
    startDate: formData.get("startDate") ?? "",
    endDate: formData.get("endDate") ?? "",
    isControlledDrug: formData.get("isControlledDrug") === "on",
    isPrn: formData.get("isPrn") === "on",
    prnMaxDosePerDay:
      prnMaxRaw && String(prnMaxRaw).trim() ? Number(prnMaxRaw) : undefined,
    prnMinIntervalMinutes:
      prnIntervalRaw && String(prnIntervalRaw).trim() ? Number(prnIntervalRaw) : undefined,
    prnReason: formData.get("prnReason") ?? "",
  });
}

/** Parsed input → DB column values. Empty strings become `null`; PRN-only fields are cleared when not PRN. */
export function normaliseMedication(data: MedicationInput) {
  return {
    name: data.name,
    form: data.form || null,
    strength: data.strength || null,
    route: data.route || null,
    directions: data.directions || null,
    prescriber: data.prescriber || null,
    startDate: data.startDate || null,
    endDate: data.endDate || null,
    isControlledDrug: data.isControlledDrug,
    isPrn: data.isPrn,
    prnMaxDosePerDay: data.isPrn ? (data.prnMaxDosePerDay ?? null) : null,
    prnMinIntervalMinutes: data.isPrn ? (data.prnMinIntervalMinutes ?? null) : null,
    prnReason: data.isPrn ? data.prnReason || null : null,
  };
}

/** Ticked `round_<slot>` checkboxes → round slots, in round order. */
export function roundsFromForm(formData: FormData): string[] {
  return MEDICATION_ROUNDS.filter((r) => formData.get(`round_${r.round}`) === "on").map(
    (r) => r.round,
  );
}
