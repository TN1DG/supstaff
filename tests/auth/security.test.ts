/**
 * AUTH & SECURITY · roles, signing-PIN messages, cron gate, retry wording
 * Sources under test: src/lib/roles.ts, src/lib/pin.ts (pinCheck), src/lib/cron.ts,
 *                     src/lib/credentials.ts (retryPhrase)
 * Tracker: docs/TESTING.md → "SEC-*"
 * DB, rate limiter and argon2 are mocked — these tests cover the decision logic only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rateLimitStatus = vi.fn();
const rateLimitHit = vi.fn();
const rateLimitClear = vi.fn();
const verifySecret = vi.fn();
const findFirst = vi.fn();

vi.mock("@/lib/rate-limit", () => ({ rateLimitStatus, rateLimitHit, rateLimitClear }));
vi.mock("@/lib/password", () => ({ verifySecret }));
vi.mock("@/db/schema", () => ({ staff: { id: "id" } }));
vi.mock("@/db", () => ({ getDb: () => ({ query: { staff: { findFirst } } }) }));

const { hasRole, ROLE_LABEL } = await import("@/lib/roles");
const { pinCheck } = await import("@/lib/pin");
const { authorizeCron } = await import("@/lib/cron");
const { retryPhrase } = await import("@/lib/credentials");

describe("SEC-ROLE · role hierarchy", () => {
  it("SEC-ROLE-01 manager ≥ support_officer ≥ bank_staff", () => {
    expect(hasRole("manager", "support_officer")).toBe(true);
    expect(hasRole("manager", "bank_staff")).toBe(true);
    expect(hasRole("support_officer", "bank_staff")).toBe(true);
  });

  it("SEC-ROLE-02 lower roles never pass a higher requirement", () => {
    expect(hasRole("bank_staff", "support_officer")).toBe(false);
    expect(hasRole("bank_staff", "manager")).toBe(false);
    expect(hasRole("support_officer", "manager")).toBe(false);
  });

  it("SEC-ROLE-03 every role meets its own level", () => {
    for (const r of ["bank_staff", "support_officer", "manager"] as const) {
      expect(hasRole(r, r)).toBe(true);
    }
  });

  it("SEC-ROLE-04 role labels are human readable", () => {
    expect(ROLE_LABEL.bank_staff).toBe("Bank staff");
    expect(ROLE_LABEL.support_officer).toBe("Support officer");
  });
});

describe("SEC-PIN · pinCheck", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    rateLimitStatus.mockResolvedValue({ ok: true });
    rateLimitHit.mockResolvedValue({ ok: true });
    findFirst.mockResolvedValue({ pinHash: "hash" });
  });

  it("SEC-PIN-01 correct PIN → null (success) and clears the failure counter", async () => {
    verifySecret.mockResolvedValue(true);
    expect(await pinCheck("staff-1", "1234")).toBeNull();
    expect(rateLimitClear).toHaveBeenCalledWith("pin:staff-1");
  });

  it("SEC-PIN-02 wrong PIN → 'That PIN is not right.' and counts a failure", async () => {
    verifySecret.mockResolvedValue(false);
    expect(await pinCheck("staff-1", "9999")).toBe("That PIN is not right.");
    expect(rateLimitHit).toHaveBeenCalledWith("pin:staff-1", expect.objectContaining({ limit: 5 }));
  });

  it.each([["123"], ["1234567"], ["12a4"], [""], ["    "]])(
    "SEC-PIN-03 malformed PIN %j is rejected without touching argon2 and counts a failure",
    async (pin) => {
      expect(await pinCheck("staff-1", pin)).toBe("That PIN is not right.");
      expect(verifySecret).not.toHaveBeenCalled();
      expect(rateLimitHit).toHaveBeenCalled();
    },
  );

  it("SEC-PIN-04 surrounding spaces are trimmed (' 1234 ' is valid)", async () => {
    verifySecret.mockResolvedValue(true);
    expect(await pinCheck("staff-1", " 1234 ")).toBeNull();
    expect(verifySecret).toHaveBeenCalledWith("hash", "1234");
  });

  it("SEC-PIN-05 no PIN set → setup nudge message", async () => {
    findFirst.mockResolvedValue({ pinHash: null });
    expect(await pinCheck("staff-1", "1234")).toBe(
      "Set a signing PIN first (in your account) to sign this off.",
    );
  });

  it("SEC-PIN-06 already locked → lockout message, no argon2 work", async () => {
    rateLimitStatus.mockResolvedValue({ ok: false, retryAfterSec: 1500 });
    expect(await pinCheck("staff-1", "1234")).toBe("Too many wrong PINs — try again in about 25 minutes.");
    expect(verifySecret).not.toHaveBeenCalled();
  });

  it("SEC-PIN-07 the failure that trips the limit returns the lockout message", async () => {
    verifySecret.mockResolvedValue(false);
    rateLimitHit.mockResolvedValue({ ok: false, retryAfterSec: 1800 });
    expect(await pinCheck("staff-1", "0000")).toBe("Too many wrong PINs — try again in about 30 minutes.");
  });

  it("SEC-PIN-08 singular minute wording", async () => {
    rateLimitStatus.mockResolvedValue({ ok: false, retryAfterSec: 30 });
    expect(await pinCheck("staff-1", "1234")).toBe("Too many wrong PINs — try again in about 1 minute.");
  });
});

describe("SEC-CRON · authorizeCron", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  const req = (auth?: string) =>
    new Request("https://x/api/cron/outbox", { headers: auth ? { authorization: auth } : {} });

  it("SEC-CRON-01 correct bearer secret → allowed", () => {
    process.env.CRON_SECRET = "s3cret";
    expect(authorizeCron(req("Bearer s3cret"))).toBeNull();
  });

  it("SEC-CRON-02 wrong or missing secret → 401", () => {
    process.env.CRON_SECRET = "s3cret";
    expect(authorizeCron(req("Bearer nope"))?.status).toBe(401);
    expect(authorizeCron(req())?.status).toBe(401);
  });

  it("SEC-CRON-03 no secret configured in production → 503 (fails closed)", () => {
    delete process.env.CRON_SECRET;
    (process.env as Record<string, string>).NODE_ENV = "production";
    expect(authorizeCron(req())?.status).toBe(503);
  });

  it("SEC-CRON-04 no secret configured in development → allowed (local convenience)", () => {
    delete process.env.CRON_SECRET;
    (process.env as Record<string, string>).NODE_ENV = "development";
    expect(authorizeCron(req())).toBeNull();
  });
});

describe("SEC-REAUTH · retryPhrase", () => {
  it("SEC-REAUTH-01 ≤ 60s reads 'in about a minute'", () => {
    expect(retryPhrase(5)).toBe("in about a minute");
    expect(retryPhrase(60)).toBe("in about a minute");
  });

  it("SEC-REAUTH-02 longer waits round up to whole minutes", () => {
    expect(retryPhrase(61)).toBe("in about 2 minutes");
    expect(retryPhrase(900)).toBe("in about 15 minutes");
  });
});
