import { describe, expect, it } from "vitest";
import {
  REVALIDATE_SECONDS,
  STEP_UP_SECONDS,
  chooseStaffForMicrosoft,
  isAgency,
  isStaffUsable,
  needsRevalidation,
  passwordSignInAllowed,
  stepUpSatisfied,
  tenantFromIssuer,
} from "@/lib/sso-policy";
import { canAccessHandover } from "@/lib/agency";

const TENANT = "0a1b2c3d-1111-2222-3333-444455556666";
const row = (id: string, entraOid: string | null = null) => ({ id, entraOid });

describe("which roles may use a password", () => {
  it("before Microsoft is configured, everyone can (no lock-out on fresh installs)", () => {
    expect(passwordSignInAllowed("manager", false)).toBe(true);
    expect(passwordSignInAllowed("support_officer", false)).toBe(true);
  });

  it("once Microsoft is on, only agency (bank) staff can", () => {
    expect(passwordSignInAllowed("bank_staff", true)).toBe(true);
    expect(passwordSignInAllowed("support_officer", true)).toBe(false);
    expect(passwordSignInAllowed("manager", true)).toBe(false);
    expect(isAgency("bank_staff")).toBe(true);
  });
});

describe("matching a Microsoft account to a staff row", () => {
  it("uses the row already linked to this oid", () => {
    const d = chooseStaffForMicrosoft({ oid: "o1", byOid: row("s1", "o1"), byEmail: row("s2") });
    expect(d).toEqual({ action: "use", person: row("s1", "o1") });
  });

  it("links by email the first time only", () => {
    const d = chooseStaffForMicrosoft({ oid: "o1", byOid: null, byEmail: row("s1") });
    expect(d.action).toBe("link");
  });

  it("refuses a reused email that is linked to a different Microsoft account", () => {
    // Leaver j.smith (oid o-old); new starter given j.smith@ (oid o-new).
    const d = chooseStaffForMicrosoft({
      oid: "o-new",
      byOid: null,
      byEmail: row("leaver", "o-old"),
    });
    expect(d).toEqual({ action: "deny", reason: "email_linked_elsewhere" });
  });

  it("refuses someone the manager hasn't added", () => {
    const d = chooseStaffForMicrosoft({ oid: "o1", byOid: null, byEmail: null });
    expect(d).toEqual({ action: "deny", reason: "not_registered" });
  });
});

describe("account still usable", () => {
  it("inactive accounts are refused", () => {
    expect(isStaffUsable({ active: false, engagedUntil: null }, "2026-11-30")).toBe(false);
  });
  it("agency engagement ends after its last day", () => {
    const p = { active: true, engagedUntil: "2026-11-30" };
    expect(isStaffUsable(p, "2026-11-30")).toBe(true);
    expect(isStaffUsable(p, "2026-12-01")).toBe(false);
  });
});

describe("session re-check", () => {
  it("re-reads the staff row every REVALIDATE_SECONDS, and for old tokens", () => {
    expect(needsRevalidation(undefined, 1000)).toBe(true);
    expect(needsRevalidation(1000, 1000 + REVALIDATE_SECONDS - 1)).toBe(false);
    expect(needsRevalidation(1000, 1000 + REVALIDATE_SECONDS)).toBe(true);
  });
});

describe("PIN step-up for Microsoft users (boundary on time)", () => {
  const signedIn = 10_000;
  it("allowed right after a Microsoft sign-in, up to the limit", () => {
    expect(stepUpSatisfied("microsoft", signedIn, signedIn + 5)).toBe(true);
    expect(stepUpSatisfied("microsoft", signedIn, signedIn + STEP_UP_SECONDS)).toBe(true);
  });
  it("refused one second past the limit, e.g. a sign-in 2 hours ago", () => {
    expect(stepUpSatisfied("microsoft", signedIn, signedIn + STEP_UP_SECONDS + 1)).toBe(false);
    expect(stepUpSatisfied("microsoft", signedIn, signedIn + 2 * 3600)).toBe(false);
  });
  it("never satisfied for password users (they confirm with their password)", () => {
    expect(stepUpSatisfied("password", signedIn, signedIn)).toBe(false);
  });
});

describe("tenant lock", () => {
  it("accepts only a single-tenant issuer", () => {
    expect(tenantFromIssuer(`https://login.microsoftonline.com/${TENANT}/v2.0`)).toBe(TENANT);
    expect(tenantFromIssuer("https://login.microsoftonline.com/common/v2.0")).toBeNull();
    expect(tenantFromIssuer("https://login.microsoftonline.com/organizations/v2.0")).toBeNull();
    expect(tenantFromIssuer(undefined)).toBeNull();
  });
});

describe("agency handover access", () => {
  const now = new Date("2026-11-30T03:00:00Z"); // 03:00 UK, last night's shift
  it("agency staff: tonight's and the previous shift only", () => {
    const agency = { role: "bank_staff" as const };
    expect(canAccessHandover(agency, { handoverDate: "2026-11-29", shift: "night" }, now)).toBe(true);
    expect(canAccessHandover(agency, { handoverDate: "2026-11-29", shift: "late" }, now)).toBe(true);
    expect(canAccessHandover(agency, { handoverDate: "2026-11-29", shift: "early" }, now)).toBe(false);
    expect(canAccessHandover(agency, { handoverDate: "2026-11-20", shift: "night" }, now)).toBe(false);
  });
  it("permanent staff: every handover", () => {
    const officer = { role: "support_officer" as const };
    expect(canAccessHandover(officer, { handoverDate: "2026-11-20", shift: "night" }, now)).toBe(true);
  });
});
