import { and, eq } from "drizzle-orm";
import type { Database } from "@/db";
import { residents, sites } from "@/db/schema";
import { writeAudit } from "@/lib/audit";
import { SalesforceClient, soqlString } from "./client";
import { isSalesforceId, type SalesforceMapping } from "./config";

/** Fields Salesforce owns once a resident is linked (read-only in Supstaff). */
export const SF_OWNED_FIELDS = [
  "firstName",
  "lastName",
  "preferredName",
  "room",
  "dateOfBirth",
  "admissionDate",
] as const;
type OwnedField = (typeof SF_OWNED_FIELDS)[number];
type Owned = Record<OwnedField, string | null>;

export type SfResident = Owned & { salesforceId: string };
export type LocalResident = Owned & {
  id: string;
  salesforceId: string | null;
  status: "active" | "on_leave" | "discharged";
};

export type SyncPlan = {
  create: SfResident[];
  update: { id: string; changes: Partial<Owned>; link?: string; reactivate?: boolean }[];
  discharge: string[];
  skipped: { salesforceId: string; reason: string }[];
  /** Hand-entered residents still not linked to any Salesforce Contact. */
  unlinkedManual: string[];
  /** Set when the guard refused to discharge (e.g. empty snapshot). */
  dischargeBlocked?: string;
};

const norm = (s: string | null) => (s ?? "").trim().toLowerCase();

/**
 * Diff a full Salesforce snapshot (one project's residents) against this
 * site's residents. Pure: no I/O, so every rule is unit-tested.
 *
 *  - Match on Salesforce ID, never on name.
 *  - A hand-entered resident is linked only on an exact, *unique* match of
 *    first name + surname + date of birth; otherwise a new resident is created.
 *  - Linked residents missing from the snapshot are discharged (archived, never
 *    deleted — their records must be kept) unless the guard trips.
 */
export function planResidentSync(sf: SfResident[], local: LocalResident[]): SyncPlan {
  const plan: SyncPlan = { create: [], update: [], discharge: [], skipped: [], unlinkedManual: [] };
  const bySfId = new Map(local.filter((r) => r.salesforceId).map((r) => [r.salesforceId!, r]));
  const claimed = new Set<string>();
  const seen = new Set<string>();

  for (const c of sf) {
    if (!c.firstName?.trim() || !c.lastName?.trim()) {
      plan.skipped.push({ salesforceId: c.salesforceId, reason: "missing first name or surname" });
      continue;
    }
    seen.add(c.salesforceId);

    const linked = bySfId.get(c.salesforceId);
    if (linked) {
      const changes = diffOwned(linked, c);
      const reactivate = linked.status === "discharged";
      if (Object.keys(changes).length || reactivate) {
        plan.update.push({ id: linked.id, changes, ...(reactivate ? { reactivate } : {}) });
      }
      continue;
    }

    const candidates = local.filter(
      (r) =>
        !r.salesforceId &&
        !claimed.has(r.id) &&
        r.status !== "discharged" &&
        !!r.dateOfBirth &&
        r.dateOfBirth === c.dateOfBirth &&
        norm(r.firstName) === norm(c.firstName) &&
        norm(r.lastName) === norm(c.lastName),
    );
    if (candidates.length === 1) {
      claimed.add(candidates[0].id);
      plan.update.push({ id: candidates[0].id, changes: diffOwned(candidates[0], c), link: c.salesforceId });
    } else {
      plan.create.push(c);
    }
  }

  const missing = local.filter(
    (r) => r.salesforceId && !seen.has(r.salesforceId) && r.status !== "discharged",
  );
  const linkedActive = local.filter((r) => r.salesforceId && r.status !== "discharged").length;
  // Guard: an empty or suddenly tiny snapshot usually means a wrong project ID
  // or a revoked permission, not a mass discharge. Hold and report instead.
  if (missing.length > 0 && (sf.length === 0 || (missing.length >= 3 && missing.length * 2 > linkedActive))) {
    plan.dischargeBlocked = `Salesforce returned ${sf.length} resident(s) but ${missing.length} of ${linkedActive} linked residents are missing — not discharging anyone. Check the project ID and the integration user's access.`;
  } else {
    plan.discharge = missing.map((r) => r.id);
  }

  plan.unlinkedManual = local
    .filter((r) => !r.salesforceId && !claimed.has(r.id) && r.status !== "discharged")
    .map((r) => r.id);
  return plan;
}

function diffOwned(local: Owned, sf: Owned): Partial<Owned> {
  const changes: Partial<Owned> = {};
  for (const f of SF_OWNED_FIELDS) {
    if ((local[f] ?? null) !== (sf[f] ?? null)) changes[f] = sf[f] ?? null;
  }
  return changes;
}

/** Map a raw Contact record using the configured field names. */
export function contactToResident(
  rec: Record<string, unknown>,
  f: SalesforceMapping["resident"]["fields"],
): SfResident {
  const str = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v).trim());
  return {
    salesforceId: String(rec.Id),
    firstName: str(rec[f.firstName]),
    lastName: str(rec[f.lastName]),
    preferredName: str(rec[f.preferredName]),
    room: str(rec[f.room]),
    dateOfBirth: str(rec[f.dateOfBirth])?.slice(0, 10) ?? null,
    admissionDate: str(rec[f.admissionDate])?.slice(0, 10) ?? null,
  };
}

export function residentSoql(m: SalesforceMapping, projectId: string): string {
  if (!isSalesforceId(projectId)) throw new Error(`Invalid Salesforce project ID "${projectId}"`);
  const r = m.resident;
  const cols = ["Id", ...new Set(Object.values(r.fields))].join(", ");
  const extra = r.activeWhere.trim() ? ` AND (${r.activeWhere})` : "";
  return `SELECT ${cols} FROM ${r.object} WHERE ${r.projectField} = ${soqlString(projectId)}${extra}`;
}

export type SiteSyncResult = {
  siteId: string;
  created: number;
  updated: number;
  linked: number;
  discharged: number;
  skipped: number;
  unlinkedManual: number;
  dischargeBlocked?: string;
};

const ACTOR = { actorStaffId: null, actorName: "Salesforce sync" };
const CTX = { ip: null, userAgent: "salesforce-sync" };

/** Fetch first, then apply the whole plan in one transaction (all or nothing). */
export async function syncSiteResidents(
  db: Database,
  client: SalesforceClient,
  mapping: SalesforceMapping,
  site: { id: string; salesforceProjectId: string },
): Promise<SiteSyncResult> {
  const records = await client.query<Record<string, unknown>>(
    residentSoql(mapping, site.salesforceProjectId),
  );
  const sf = records.map((r) => contactToResident(r, mapping.resident.fields));

  const local = (await db.query.residents.findMany({
    where: eq(residents.siteId, site.id),
    columns: {
      id: true,
      salesforceId: true,
      status: true,
      firstName: true,
      lastName: true,
      preferredName: true,
      room: true,
      dateOfBirth: true,
      admissionDate: true,
    },
  })) as LocalResident[];

  const plan = planResidentSync(sf, local);
  const now = new Date();

  await db.transaction(async (tx) => {
    for (const c of plan.create) {
      const { salesforceId, firstName, lastName, ...rest } = c;
      const [row] = await tx
        .insert(residents)
        .values({ siteId: site.id, salesforceId, firstName: firstName!, lastName: lastName!, ...rest, status: "active" })
        .returning({ id: residents.id });
      await writeAudit(tx, { siteId: site.id, ...ACTOR, action: "resident.sf_create", entityType: "resident", entityId: row.id, after: { salesforceId } }, CTX);
    }
    for (const u of plan.update) {
      const before = local.find((r) => r.id === u.id);
      await tx
        .update(residents)
        .set({
          // Names are never null here: contacts without them are skipped.
          ...(u.changes as Omit<Partial<Owned>, "firstName" | "lastName"> & {
            firstName?: string;
            lastName?: string;
          }),
          ...(u.link ? { salesforceId: u.link } : {}),
          ...(u.reactivate ? { status: "active" as const, archivedAt: null } : {}),
          updatedAt: now,
        })
        .where(and(eq(residents.id, u.id), eq(residents.siteId, site.id)));
      await writeAudit(
        tx,
        {
          siteId: site.id,
          ...ACTOR,
          action: u.link ? "resident.sf_link" : u.reactivate ? "resident.sf_reactivate" : "resident.sf_update",
          entityType: "resident",
          entityId: u.id,
          before: before && Object.fromEntries(Object.keys(u.changes).map((k) => [k, before[k as OwnedField]])),
          after: { ...u.changes, ...(u.link ? { salesforceId: u.link } : {}) },
        },
        CTX,
      );
    }
    for (const id of plan.discharge) {
      await tx
        .update(residents)
        .set({ status: "discharged", archivedAt: now, updatedAt: now })
        .where(and(eq(residents.id, id), eq(residents.siteId, site.id)));
      await writeAudit(tx, { siteId: site.id, ...ACTOR, action: "resident.sf_discharge", entityType: "resident", entityId: id }, CTX);
    }
    await tx.update(sites).set({ salesforceSyncedAt: now }).where(eq(sites.id, site.id));
  });

  return {
    siteId: site.id,
    created: plan.create.length,
    updated: plan.update.filter((u) => !u.link).length,
    linked: plan.update.filter((u) => u.link).length,
    discharged: plan.discharge.length,
    skipped: plan.skipped.length,
    unlinkedManual: plan.unlinkedManual.length,
    ...(plan.dischargeBlocked ? { dischargeBlocked: plan.dischargeBlocked } : {}),
  };
}
