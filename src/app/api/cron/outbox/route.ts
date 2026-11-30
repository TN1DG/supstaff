import { NextResponse } from "next/server";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { outbox } from "@/db/schema";
import { authorizeCron } from "@/lib/cron";
import { OUTBOX_MAX_ATTEMPTS } from "@/lib/outbox";
import { pruneRateLimits } from "@/lib/rate-limit";
import { deliverHandover, getSalesforce } from "@/lib/salesforce/daily-log";

export const dynamic = "force-dynamic";

const BATCH_SIZE = 50;
/** Don't retry a Salesforce row that was attempted more recently than this. */
const RETRY_BACKOFF_SEC = 5 * 60;
/** A row left `processing` this long belongs to a crashed run: reclaim it. */
const STALE_PROCESSING_SEC = 15 * 60;

type ClaimedRow = {
  id: string;
  site_id: string | null;
  entity_type: string;
  entity_id: string;
  payload: unknown;
  attempts: number;
};

/**
 * Drains the transactional outbox. Protected by CRON_SECRET.
 *
 * Salesforce rows (when the integration is configured) are claimed with
 * FOR UPDATE SKIP LOCKED, so overlapping runs never send the same row twice,
 * and delivered as idempotent upserts, so a retry after a timeout is safe.
 *
 * Every other target (Saw-it, email — and Salesforce while it's not
 * configured) isn't wired yet: each run records an attempt and why it didn't
 * go. Either way, after `OUTBOX_MAX_ATTEMPTS` a row is parked as `failed` so
 * it shows up for managers (Service settings → Delivery queue) instead of
 * retrying forever.
 */
export async function GET(request: Request) {
  const denied = authorizeCron(request);
  if (denied) return denied;

  const db = getDb();
  // Housekeeping: drop stale brute-force counters while we're here.
  const prunedRateLimits = await pruneRateLimits();
  const sf = getSalesforce();

  // ---- Salesforce delivery --------------------------------------------------
  const salesforce = { sent: 0, retrying: 0, failed: 0 };
  if (sf) {
    const claimed = (
      await db.execute(sql`
        update ${outbox}
        set status = 'processing', last_attempt_at = now(), attempts = attempts + 1
        where id in (
          select id from ${outbox}
          where target = 'salesforce'
            and (
              (status = 'pending' and (last_attempt_at is null
                or last_attempt_at < now() - make_interval(secs => ${RETRY_BACKOFF_SEC})))
              or (status = 'processing'
                and last_attempt_at < now() - make_interval(secs => ${STALE_PROCESSING_SEC}))
            )
          order by created_at
          limit ${BATCH_SIZE}
          for update skip locked
        )
        returning id, site_id, entity_type, entity_id, payload, attempts
      `)
    ).rows as ClaimedRow[];

    for (const row of claimed) {
      try {
        if (row.entity_type !== "handover") {
          throw new Error(`No Salesforce mapping for "${row.entity_type}" yet`);
        }
        const refs = await deliverHandover(db, sf.client, sf.mapping, {
          entityId: row.entity_id,
          siteId: row.site_id,
          payload: row.payload,
        });
        await db
          .update(outbox)
          .set({
            status: "sent",
            sentAt: new Date(),
            lastError: null,
            externalRef: refs.join(",").slice(0, 2000),
          })
          .where(eq(outbox.id, row.id));
        salesforce.sent++;
      } catch (err) {
        const gaveUp = row.attempts >= OUTBOX_MAX_ATTEMPTS;
        await db
          .update(outbox)
          .set({
            status: gaveUp ? "failed" : "pending",
            lastError: (err as Error).message.slice(0, 1000),
          })
          .where(eq(outbox.id, row.id));
        if (gaveUp) salesforce.failed++;
        else salesforce.retrying++;
      }
    }
  }

  // ---- Targets not wired yet: record the attempt, park after the limit ------
  // One statement for the whole queue. Right-hand sides see the row's
  // pre-update values, so `attempts + 1` is this attempt's number.
  const attempted = await db
    .update(outbox)
    .set({
      attempts: sql`${outbox.attempts} + 1`,
      lastAttemptAt: new Date(),
      lastError: sql`'Delivery to ' || ${outbox.target} || ' is not switched on yet'`,
      status: sql`case when ${outbox.attempts} + 1 >= ${OUTBOX_MAX_ATTEMPTS}
        then 'failed'::outbox_status else ${outbox.status} end`,
    })
    .where(
      and(eq(outbox.status, "pending"), sf ? ne(outbox.target, "salesforce") : undefined),
    )
    .returning({ status: outbox.status });

  return NextResponse.json({
    ok: true,
    salesforce: sf ? salesforce : "not configured",
    attempted: attempted.length,
    failed: attempted.filter((r) => r.status === "failed").length,
    prunedRateLimits,
  });
}
