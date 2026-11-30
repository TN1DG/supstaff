/**
 * UI LOGIC · colour-coding, error styling, resident ordering & risk flags
 * Sources under test: src/lib/audit-tone.ts, src/lib/form-error-tone.ts, src/lib/residents.ts
 * Tracker: docs/TESTING.md → "UI-*", "RES-*"
 */
import { describe, expect, it } from "vitest";
import { categorizeAuditAction } from "@/lib/audit-tone";
import { classifyFormError } from "@/lib/form-error-tone";
import { RESIDENT_STATUS_META, compareByRoom, riskFlagDescription } from "@/lib/residents";

describe("UI-AUDIT · audit log badge colours", () => {
  it.each([
    ["account.set_pin", "danger"],
    ["account.change_password", "danger"],
    ["staff.reset_password", "danger"],
    ["medication.archive", "warning"],
    ["medication.restore", "info"],
    ["medication.update", "info"],
    ["medication.administer", "success"],
    ["handover.submit", "success"],
  ])("UI-AUDIT-01 %s → %s", (action, tone) => {
    expect(categorizeAuditAction(action)).toBe(tone);
  });

  it("UI-AUDIT-02 security actions win over their verb (pin + update → danger)", () => {
    expect(categorizeAuditAction("account.pin.update")).toBe("danger");
  });
});

describe("UI-ERR · form error styling", () => {
  it("UI-ERR-01 'set a signing PIN' is an info nudge, not a failure", () => {
    expect(classifyFormError("Set a signing PIN first (in your account) to sign this off.").tone).toBe("info");
  });

  it("UI-ERR-02 lockout is danger", () => {
    expect(classifyFormError("Too many wrong PINs — try again in about 5 minutes.").tone).toBe("danger");
  });

  it("UI-ERR-03 everything else is danger", () => {
    expect(classifyFormError("That PIN is not right.").tone).toBe("danger");
  });

  it("UI-ERR-04 lockout and wrong-PIN use different icons", () => {
    expect(classifyFormError("Too many wrong PINs").icon).not.toBe(
      classifyFormError("That PIN is not right.").icon,
    );
  });
});

describe("RES · resident display", () => {
  it("RES-01 the three statuses look different", () => {
    const tones = new Set(Object.values(RESIDENT_STATUS_META).map((m) => m.tone));
    expect(tones.size).toBe(3);
  });

  it("RES-02 rooms sort numerically (2 before 10), no room last", () => {
    const rooms = ["10", null, "2", "1", "15"].map((room) => ({ room }));
    expect(rooms.sort(compareByRoom).map((r) => r.room)).toEqual(["1", "2", "10", "15", null]);
  });

  it("RES-03 risk flags match by substring, case-insensitive", () => {
    expect(riskFlagDescription("Falls risk")).toMatch(/risk of falling/);
    expect(riskFlagDescription("FALL RISK")).toMatch(/risk of falling/);
    expect(riskFlagDescription("Type 2 diabetic")).toMatch(/diabetes/);
  });

  it("RES-04 unknown risk flags get the generic fallback, never blank", () => {
    expect(riskFlagDescription("Something new")).toBe(
      "Flagged by the care team — check the resident's care plan for details.",
    );
  });
});
