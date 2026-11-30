import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  jobsFromVercelConfig,
  minuteKey,
  parseSchedule,
} from "../../ops/cron-schedule";

const at = (iso: string) => new Date(iso);

describe("parseSchedule", () => {
  it("matches a fixed daily time in UTC only", () => {
    const m = parseSchedule("0 3 * * *");
    expect(m(at("2026-11-30T03:00:00Z"))).toBe(true);
    expect(m(at("2026-11-30T03:01:00Z"))).toBe(false);
    expect(m(at("2026-11-30T04:00:00Z"))).toBe(false);
  });

  it("supports */n steps and comma lists", () => {
    const every15 = parseSchedule("*/15 * * * *");
    expect(every15(at("2026-11-30T10:45:00Z"))).toBe(true);
    expect(every15(at("2026-11-30T10:46:00Z"))).toBe(false);
    const twice = parseSchedule("0 8,20 * * *");
    expect(twice(at("2026-11-30T20:00:00Z"))).toBe(true);
    expect(twice(at("2026-11-30T12:00:00Z"))).toBe(false);
  });

  it("rejects unsupported or malformed expressions instead of guessing", () => {
    expect(() => parseSchedule("0 8 * * 1-5")).toThrow();
    expect(() => parseSchedule("0 3 * *")).toThrow();
    expect(() => parseSchedule("61 3 * * *")).toThrow();
  });
});

describe("jobsFromVercelConfig", () => {
  it("loads every cron in the real vercel.json", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    const jobs = jobsFromVercelConfig(config);
    expect(jobs.map((j) => j.path)).toEqual(
      expect.arrayContaining(["/api/cron/outbox", "/api/cron/night-checks"]),
    );
  });

  it("loads the container schedules, including the Salesforce sync", () => {
    const config = JSON.parse(readFileSync("ops/cron.container.json", "utf8"));
    expect(jobsFromVercelConfig(config).map((j) => j.path)).toEqual(
      expect.arrayContaining(["/api/cron/outbox", "/api/cron/salesforce-sync", "/api/cron/night-checks"]),
    );
  });

  it("returns no jobs when there is no crons array", () => {
    expect(jobsFromVercelConfig({})).toEqual([]);
  });
});

describe("minuteKey", () => {
  it("is identical within a minute so a job fires at most once", () => {
    expect(minuteKey(at("2026-11-30T03:00:05Z"))).toBe(
      minuteKey(at("2026-11-30T03:00:55Z")),
    );
  });
});
