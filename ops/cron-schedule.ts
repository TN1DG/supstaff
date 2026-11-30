/**
 * Minimal cron matching for the schedules in vercel.json, so the container
 * deployment runs exactly the same jobs at exactly the same times as Vercel.
 *
 * Supports 5-field expressions where each field is `*`, a number, `*\/n`, or a
 * comma list of numbers (e.g. "0 3 * * *", "*\/15 * * * *", "0 8,20 * * *").
 * Ranges like "1-5" are NOT supported — they are rejected loudly rather than
 * silently mis-scheduled.
 * Times are UTC, matching Vercel Cron.
 */

export type CronJob = { path: string; schedule: string };

type Field = (value: number) => boolean;

function parseField(raw: string, min: number, max: number): Field {
  if (raw === "*") return () => true;

  const step = /^\*\/(\d+)$/.exec(raw);
  if (step) {
    const n = Number(step[1]);
    if (n < 1) throw new Error(`Invalid cron step "${raw}"`);
    return (v) => (v - min) % n === 0;
  }

  if (/^\d+(,\d+)*$/.test(raw)) {
    const values = raw.split(",").map(Number);
    for (const v of values) {
      if (v < min || v > max) throw new Error(`Cron value ${v} out of range ${min}-${max}`);
    }
    return (v) => values.includes(v);
  }

  throw new Error(`Unsupported cron field "${raw}"`);
}

export function parseSchedule(expr: string): (date: Date) => boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`Cron "${expr}" must have 5 fields`);
  const [minute, hour, dom, month, dow] = [
    parseField(parts[0], 0, 59),
    parseField(parts[1], 0, 23),
    parseField(parts[2], 1, 31),
    parseField(parts[3], 1, 12),
    parseField(parts[4], 0, 6),
  ];
  return (d) =>
    minute(d.getUTCMinutes()) &&
    hour(d.getUTCHours()) &&
    dom(d.getUTCDate()) &&
    month(d.getUTCMonth() + 1) &&
    dow(d.getUTCDay());
}

/** Jobs from a parsed vercel.json; validates every schedule up front. */
export function jobsFromVercelConfig(config: unknown): CronJob[] {
  const crons = (config as { crons?: unknown })?.crons;
  if (!Array.isArray(crons)) return [];
  return crons.map((c) => {
    const { path, schedule } = c as Partial<CronJob>;
    if (typeof path !== "string" || typeof schedule !== "string") {
      throw new Error(`Invalid cron entry: ${JSON.stringify(c)}`);
    }
    parseSchedule(schedule); // throws if unsupported
    return { path, schedule };
  });
}

/** Minute key used to make sure a job fires at most once per minute. */
export function minuteKey(d: Date): string {
  return d.toISOString().slice(0, 16);
}
