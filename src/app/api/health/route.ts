import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";

export const dynamic = "force-dynamic";

/**
 * Liveness/readiness probe for container platforms (Azure Container Apps,
 * Kubernetes, docker-compose healthcheck) and uptime monitors.
 *
 *   GET /api/health          -> 200 {"ok":true}            (process is up)
 *   GET /api/health?db=1     -> 200 / 503 with db status   (can reach Postgres)
 *
 * Public on purpose and returns no data — `/api/*` is outside the auth gate.
 */
export async function GET(request: Request) {
  const checkDb = new URL(request.url).searchParams.get("db") === "1";
  if (!checkDb) return NextResponse.json({ ok: true });

  try {
    await getDb().execute(sql`select 1`);
    return NextResponse.json({ ok: true, db: "up" });
  } catch {
    return NextResponse.json({ ok: false, db: "down" }, { status: 503 });
  }
}
