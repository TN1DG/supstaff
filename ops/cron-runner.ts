/**
 * Container replacement for Vercel Cron.
 *
 * Reads the `crons` from CRON_CONFIG (in the image: ops/cron.container.json;
 * default ./vercel.json) and calls each
 * `/api/cron/*` route on schedule with `Authorization: Bearer $CRON_SECRET` —
 * exactly what Vercel does. Bundled as `cron.cjs` in the Docker image:
 *
 *   docker run -e APP_URL=http://web:3000 -e CRON_SECRET=... supstaff node cron.cjs
 *
 * On Azure Container Apps you can use scheduled Jobs that curl the same routes
 * instead; this runner is for docker-compose or any single-host deployment.
 */
import { readFileSync } from "node:fs";
import { jobsFromVercelConfig, minuteKey, parseSchedule } from "./cron-schedule";

const APP_URL = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const CRON_SECRET = process.env.CRON_SECRET;
const CONFIG_FILE = process.env.CRON_CONFIG ?? "./vercel.json";
const TICK_MS = 20_000;

if (!CRON_SECRET) {
  console.error("CRON_SECRET is not set — refusing to start (routes would reject us).");
  process.exit(1);
}

const jobs = jobsFromVercelConfig(JSON.parse(readFileSync(CONFIG_FILE, "utf8"))).map(
  (j) => ({ ...j, matches: parseSchedule(j.schedule), lastRun: "" }),
);

console.log(
  `Cron runner: ${jobs.length} job(s) against ${APP_URL} (UTC):\n` +
    jobs.map((j) => `  ${j.schedule.padEnd(14)} ${j.path}`).join("\n"),
);

async function run(path: string) {
  const started = Date.now();
  try {
    const res = await fetch(`${APP_URL}${path}`, {
      headers: { authorization: `Bearer ${CRON_SECRET}` },
      signal: AbortSignal.timeout(5 * 60_000),
    });
    const body = await res.text();
    console.log(`[${new Date().toISOString()}] ${path} -> ${res.status} in ${Date.now() - started}ms ${body.slice(0, 300)}`);
  } catch (err) {
    console.error(`[${new Date().toISOString()}] ${path} failed:`, err);
  }
}

function tick() {
  const now = new Date();
  const key = minuteKey(now);
  for (const job of jobs) {
    if (job.lastRun !== key && job.matches(now)) {
      job.lastRun = key;
      void run(job.path);
    }
  }
}

tick();
setInterval(tick, TICK_MS);
