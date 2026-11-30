import { NextResponse } from "next/server";
import { isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { sites } from "@/db/schema";
import { authorizeCron } from "@/lib/cron";
import { getSalesforce } from "@/lib/salesforce/daily-log";
import { syncSiteResidents, type SiteSyncResult } from "@/lib/salesforce/resident-sync";

export const dynamic = "force-dynamic";

/**
 * Pulls each linked site's residents from its Salesforce project and applies
 * the differences (see planResidentSync). One site failing doesn't stop the
 * others; a failed site changes nothing (fetch happens before the write).
 * Protected by CRON_SECRET.
 */
export async function GET(request: Request) {
  const denied = authorizeCron(request);
  if (denied) return denied;

  const sf = getSalesforce();
  if (!sf) return NextResponse.json({ ok: true, salesforce: "not configured" });

  const db = getDb();
  const linkedSites = await db.query.sites.findMany({
    where: isNotNull(sites.salesforceProjectId),
    columns: { id: true, salesforceProjectId: true },
  });

  const results: (SiteSyncResult | { siteId: string; error: string })[] = [];
  for (const site of linkedSites) {
    try {
      results.push(
        await syncSiteResidents(db, sf.client, sf.mapping, {
          id: site.id,
          salesforceProjectId: site.salesforceProjectId!,
        }),
      );
    } catch (err) {
      results.push({ siteId: site.id, error: (err as Error).message.slice(0, 500) });
    }
  }

  const ok = results.every((r) => !("error" in r));
  return NextResponse.json({ ok, sites: results }, { status: ok ? 200 : 502 });
}
