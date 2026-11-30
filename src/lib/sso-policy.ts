import type { StaffRole } from "@/db/schema";

/**
 * Sign-in rules, kept free of the database so each one is unit-tested.
 *
 *  - Permanent staff (support officers, managers) sign in with Microsoft.
 *  - Agency staff (`bank_staff`) have no Microsoft account here and sign in
 *    with a Supstaff password.
 *  - Until Microsoft sign-in is configured (local dev, demos) passwords work
 *    for everyone, so nobody can be locked out of a fresh install.
 */

export type AuthMethod = "microsoft" | "password";

/** Re-read the staff row this often, so deactivation bites within minutes. */
export const REVALIDATE_SECONDS = 5 * 60;
/** Setting a signing PIN needs a Microsoft sign-in at most this old. */
export const STEP_UP_SECONDS = 10 * 60;

export function isAgency(role: StaffRole): boolean {
  return role === "bank_staff";
}

export function passwordSignInAllowed(
  role: StaffRole,
  microsoftEnabled: boolean,
): boolean {
  return !microsoftEnabled || isAgency(role);
}

type Candidate = { id: string; entraOid: string | null };

export type LinkDecision<T extends Candidate> =
  | { action: "use"; person: T }
  | { action: "link"; person: T }
  | { action: "deny"; reason: "not_registered" | "email_linked_elsewhere" };

/**
 * Which staff row is this Microsoft account? The immutable `oid` wins. Email is
 * only used once, to link a row that has never been linked. If the email's row
 * is already linked to a *different* oid, the address has been reassigned (or
 * spoofed): refuse rather than hand over someone else's account and history.
 */
export function chooseStaffForMicrosoft<T extends Candidate>(input: {
  oid: string;
  byOid: T | null | undefined;
  byEmail: T | null | undefined;
}): LinkDecision<T> {
  if (input.byOid) return { action: "use", person: input.byOid };
  if (!input.byEmail) return { action: "deny", reason: "not_registered" };
  if (input.byEmail.entraOid && input.byEmail.entraOid !== input.oid) {
    return { action: "deny", reason: "email_linked_elsewhere" };
  }
  return { action: "link", person: input.byEmail };
}

/** Active, and (for agency staff) still within their engagement end date. */
export function isStaffUsable(
  person: { active: boolean; engagedUntil: string | null },
  today: string,
): boolean {
  if (!person.active) return false;
  return !person.engagedUntil || person.engagedUntil >= today;
}

export function needsRevalidation(checkedAt: number | undefined, now: number) {
  return !checkedAt || now - checkedAt >= REVALIDATE_SECONDS;
}

/** Microsoft users have no Supstaff password: a fresh sign-in proves it's them. */
export function stepUpSatisfied(
  authMethod: AuthMethod | undefined,
  authAt: number | undefined,
  now: number,
): boolean {
  return authMethod === "microsoft" && !!authAt && now - authAt <= STEP_UP_SECONDS;
}

/** Tenant GUID from an issuer like https://login.microsoftonline.com/<tid>/v2.0 */
export function tenantFromIssuer(issuer: string | undefined): string | null {
  const m = issuer?.match(
    /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0\/?$/i,
  );
  return m ? m[1].toLowerCase() : null;
}

/** Login-page messages for `?error=` codes we set ourselves. */
export const SIGN_IN_ERRORS: Record<string, string> = {
  not_registered:
    "Your Microsoft account isn't set up in Supstaff yet. Ask your manager to add you with this email address.",
  email_linked_elsewhere:
    "This email is already linked to a different Microsoft account. Ask your manager to check your Supstaff account.",
  inactive: "Your Supstaff account isn't active. Ask your manager.",
  wrong_tenant: "Sign in with your work Microsoft account.",
};

/** stepUpSatisfied against the current time (for server components). */
export function stepUpSatisfiedNow(
  authMethod: AuthMethod | undefined,
  authAt: number | undefined,
): boolean {
  return stepUpSatisfied(authMethod, authAt, Math.floor(Date.now() / 1000));
}
